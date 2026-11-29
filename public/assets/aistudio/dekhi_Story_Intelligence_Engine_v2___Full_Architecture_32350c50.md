# dekhi Story Intelligence Engine v2 — Full Architecture

v1 ব্লুপ্রিন্টের ওপর ভিত্তি করে এই v2। নতুন যা যোগ হয়েছে: Story representation ও drift control, learned scorer, syndication (wire copy) detection, relation types, claim-level conflict detection, concrete lifecycle rules, review-queue operations, পূর্ণ schema, evaluation ও rollout।

---

## 0. Design Principles

1. **Topic ≠ Event।** Article → Story (Event) → Topic, তিন স্তর কখনো মেশানো যাবে না।
2. **False merge সবচেয়ে ব্যয়বহুল ভুল।** Threshold ও training loss দুটোতেই merge-এর penalty বেশি।
3. **Cheap first, expensive last।** Filter → learned scorer → cross-encoder/LLM judge। LLM শুধু uncertain band-এ।
4. **Explainable।** প্রতিটি decision-এর feature, score, reason সংরক্ষিত।
5. **Immutable history।** Merge/split/reassign সবই append-only audit log।
6. **Null, don't guess।** Article-এ না থাকলে field `null`।
7. **Versioned everything।** Model, prompt, schema, threshold সবকিছুর version থাকবে; যেকোনো সময় reprocess করা যাবে।
8. **Idempotent pipeline।** একই article দুইবার প্রসেস হলেও ফল একই।
9. **Bangla-first, multilingual-ready।** English/Hindi/Urdu source যোগ করলে redesign লাগবে না।
10. **Modular monolith।** Python NLP sidecar ছাড়া একটিই deployable।

---

## 1. System Overview

```
[Extractors] -> Ingestion Queue
      |
      v
[Normalize] -> [Dedup + Syndication] -> [Understanding: NER, Event, Claims, Embedding]
      |
      v
[Candidate Retrieval: Vector + BM25 + Entity + Time -> RRF fusion]
      |
      v
[Matching: Stage A rules -> Stage B learned scorer -> Stage C judge]
      |
      v
[Decision: ASSIGN | LINK_AS_RELATED | NEW_STORY | REVIEW]
      |
      v
[Story State Update + Drift Guard] -> [Lifecycle] -> [Analysis] -> [Ranking] -> [API/Feed/Ask dekhi]
      ^
      +-- Offline: re-cluster, merge/split proposals, eval, threshold calibration
```

তিনটি path আছে:

| Path | Latency লক্ষ্য | কাজ |
| --- | --- | --- |
| **Online (hot)** | < 5s p95 | normalize, dedup, understanding, retrieval, matching, decision |
| **Near-line** | < 2 min | story analysis, timeline, ranking refresh |
| **Offline (batch)** | ঘণ্টা/দৈনিক | re-clustering, drift audit, calibration, evaluation |

---

## 2. Ingestion, Deduplication ও Syndication

### 2.1 Ingestion

- প্রতি source-এর জন্য আলাদা extractor adapter; output একই `RawArticle` contract।
- Extractor health: প্রতি source-এর success rate, empty-body rate, selector-break alert।
- Raw HTML object storage-এ রাখো (reprocess-এর জন্য); DB-তে শুধু extracted text।

### 2.2 Normalization

- Unicode **NFC** normalization; ZWJ/ZWNJ-এর নিয়ম সংজ্ঞায়িত করো (যুক্তাক্ষর বাঁচিয়ে অপ্রয়োজনীয় zero-width char সরাও)।
- বাংলা সংখ্যা ↔ ASCII সংখ্যা: **দুটি ফর্মই** রাখো (display বনাম matching)।
- ড়/ঢ়/য়-এর বিকল্প encoding একীভূত করো; punctuation (।, ॥, “ ”) normalize।
- তারিখ: ইংরেজি, বাংলা ক্যালেন্ডার ও আপেক্ষিক শব্দ (আজ, গতকাল, শনিবার) → absolute date, `published_at`-কে anchor ধরে।
- Boilerplate ও “আরও পড়ুন” লিংক-ব্লক সরাও।
- Quality gate: body < N শব্দ, paywall stub, লাইভ-ব্লগ placeholder → `quality = low`, story matching থেকে বাদ বা আলাদা treatment।

### 2.3 Duplicate Detection (তিন স্তর)

1. **Exact:** canonical URL + content hash।
2. **Near-duplicate:** SimHash/MinHash (5-gram shingle); একই source-এর edit/republish হলে `article_versions`-এ নতুন version।
3. **Cross-source syndication:** BSS, UNB, রয়টার্স, এপি, এএফপি অনুবাদ কপি।

### 2.4 Syndication Detector (v1-এ ছিল না)

সমস্যা: ১০টি outlet একই BSS কপি ছাপালে সেটি ১০টি স্বাধীন রিপোর্ট নয়।

- Byline/dateline প্যাটার্ন (“বাসস”, “নিজস্ব প্রতিবেদক” ইত্যাদি) থেকে `origin_hint`।
- Near-duplicate cluster-এ প্রথম প্রকাশক = `origin_article`।
- প্রতিটি article-এর `independence_group_id`: syndicated কপিগুলো একই group; ranking ও “কতজন রিপোর্ট করেছে” গণনায় group-কে ১ ধরা হবে।
- UI-তে আলাদা লেবেল: “৩টি সংবাদমাধ্যম বাসস-এর কপি ছেপেছে”।

---

## 3. Article Understanding Layer

### 3.1 Entity Extraction ও Linking

**Pipeline:** Bangla NER (fine-tuned) + curated gazetteer + rule patterns → **Entity Linking** canonical KB-তে।

- Canonical KB: `entities` (id, type, canonical\_name\_bn/en, wikidata\_id) ও `entity_aliases` (alias, lang, confidence)।
- পদবি-নির্ভর রেফারেন্স (“অর্থমন্ত্রী”, “প্রধান উপদেষ্টা”) একটি **time-bound role table** দিয়ে ব্যক্তিতে resolve করো (কে কখন কোন পদে ছিলেন)। না জানলে role entity হিসেবেই রাখো।
- Linking confidence < threshold হলে `unlinked` রাখো; অনুমান করে জোড়া লাগানো নিষেধ।
- Location hierarchy: ঢাকা → ঢাকা বিভাগ → বাংলাদেশ; matching-এ hierarchy-aware score (ঢাকার ঘটনা বনাম বাংলাদেশের ঘটনা = compatible, ঢাকা বনাম চট্টগ্রাম = conflict)।

### 3.2 Event Extraction (structured)

শুধু LLM prompt নয়, কঠোর JSON schema + validation:

```json
{
  "event_type": "policy_announcement",
  "event_phase": "announcement | reaction | implementation | reversal | investigation | outcome | other",
  "subject": {"entity_id": "gov_bd", "text": "সরকার"},
  "action": {"verb_lemma": "ঘোষণা", "polarity": "affirm | negate | reverse"},
  "object": {"text": "বাজেট"},
  "location": {"entity_id": "dhaka", "text": "ঢাকা"},
  "event_time": {"value": "2026-11-29", "precision": "day", "source": "explicit | relative | null"},
  "numbers": [{"label": "attendance", "value": 500, "unit": null}],
  "evidence_spans": [{"field": "action", "start": 120, "end": 168}]
}
```

- `event_type` একটি **নিয়ন্ত্রিত taxonomy** (≈৪০–৬০টি: নীতি ঘোষণা, দুর্ঘটনা, গ্রেপ্তার, নির্বাচন, ম্যাচ, ইত্যাদি)।
- **`event_phase`** নতুন: বাজেট ঘোষণা (announcement) ও বিরোধী দলের প্রতিক্রিয়া (reaction) আলাদা phase, ফলে আলাদা event।
- **`polarity`** নতুন: ঘোষণা বনাম বাতিল ধরার জন্য।
- প্রতিটি field-এর `evidence_span`; span article-এ না পেলে field বাতিল (hallucination guard)।
- **খরচ নিয়ন্ত্রণ:** ছোট fine-tuned/distilled model প্রথমে; confidence কম বা জটিল হলে বড় LLM। ফলাফল `(article_hash, prompt_version)` key-তে cache।

### 3.3 Claim Extraction

প্রতিটি article থেকে atomic claim: `(who said/reported, what, number/date, attribution_type)`। Attribution type: `official_statement`, `eyewitness`, `anonymous_source`, `expert`, `document`, `outlet_own_reporting`। এটিই পরে Common/New/Conflict analysis-এর ভিত্তি।

### 3.4 Embeddings

- Multilingual model (যেমন bge-m3 / multilingual-e5-large) বাংলায় benchmark করে বাছাই; শুরুতে ২টি candidate A/B।
- **চারটি vector:** `title`, `lead (প্রথম ২–৩ অনুচ্ছেদ)`, `full (chunk-mean)`, `event_summary`।
- Lead vector সবচেয়ে বেশি discriminative; long article-এর শেষের background noise matching নষ্ট না করে।
- Embedding model পরিবর্তন মানে নতুন `model_version` কলাম; পুরোনো vector মুছো না, dual-write করে migrate।

---

## 4. Candidate Retrieval Engine

### 4.1 Index কিসের ওপর?

শুধু article নয়, **Story-level index** ও রাখো:

- `story_embeddings`: story-র একাধিক exemplar vector (§5 দেখো)।
- Story-level BM25 document (title + top entities + key phrases)।
- Active window: ডিফল্ট শেষ **৭২ ঘণ্টায়** active/developing story; বাকিগুলো দ্বিতীয় প্রচেষ্টায় (long-tail follow-up)।

### 4.2 চার রিট্রিভার

| Retriever | ইনপুট | Top-K |
| --- | --- | --- |
| Vector (pgvector HNSW) | lead + event\_summary vector | 30 |
| BM25 (PG FTS বা OpenSearch) | নাম, সংখ্যা, আইনের নাম | 30 |
| Entity | linked entities (IDF-weighted) | 30 |
| Temporal/Phase | event\_time ± window, একই event\_type | 20 |

### 4.3 Fusion

**Reciprocal Rank Fusion (RRF):** `score(s) = Σ 1 / (k + rank_r(s))`, k≈60। এতে ভিন্ন scale-এর score মেশানোর সমস্যা নেই। শেষে top **N=15** candidate; প্রতিটির সঙ্গে কোন retriever থেকে এসেছে সেটি সংরক্ষিত (debug ও recall measurement-এর জন্য)।

**Recall metric:** labeled data-য় “সঠিক story candidate list-এ আছে কি?” — Candidate Recall@15 ≥ 98% লক্ষ্য। এটি না পেলে downstream কোনো কাজে আসবে না।

---

## 5. Story Representation ও Drift Control (v1-এর বড় ফাঁক)

### 5.1 Story State

প্রতিটি Story-তে থাকবে:

- **Anchor event signature:** প্রথম/সবচেয়ে বিশ্বস্ত article থেকে (event\_type, subject, action, location, event\_time)।
- **Core entities:** কমপক্ষে ২টি article-এ আসা entity (frequency-weighted); **peripheral entities** আলাদা।
- **Exemplar embeddings:** সর্বোচ্চ ১০টি (clustering/k-medoids দিয়ে বাছাই), একটি centroid নয়। কারণ story-তে একাধিক angle থাকে।
- **Time span:** `event_time_min/max`, `first_seen`, `last_article_at`।
- **Cohesion score:** member article-গুলোর গড় pairwise similarity।

### 5.2 Update Rules

- নতুন article যোগ হলে exemplar set recompute (incremental)।
- **Anchor অপরিবর্তনীয়:** story-র “সংজ্ঞা” ধীরে ধীরে সরে যেতে পারবে না। Anchor বদলাতে হলে audit-logged manual/auto-approved action।

### 5.3 Drift Guard

প্রতিটি নতুন member যোগের পর:

1. Article ↔ **anchor** similarity আলাদাভাবে পরীক্ষা (chain effect রোধ: A\~B, B\~C কিন্তু A≁C)।
2. Cohesion সীমার নিচে নামলে story `needs_split_review` ফ্ল্যাগ।
3. Core-entity overlap < ন্যূনতম হলে নতুন article assign না করে REVIEW।

Chaining (single-linkage ব্যথা) এই guard-ই ঠেকাবে।

---

## 6. Story Matching Engine

### 6.1 তিন-ধাপের Cascade

**Stage A — Hard Rules (microsecond):**

- ভিন্ন `event_type` family + কোনো core entity মিল নেই → reject।
- `event_time` precision-সহ ব্যবধান বেশি (যেমন > ৭ দিন, দুর্ঘটনা/ম্যাচ জাতীয় type-এ) → reject; policy/investigation type-এ বেশি window।
- লোকেশন hierarchy-তে স্পষ্ট conflict + একই type → reject বা penalty।

**Stage B — Learned Pairwise Scorer:**

হাতে-বসানো weight বাদ। Gradient boosting (LightGBM) বা logistic regression, labeled pair-এ train, **calibrated** probability (isotonic/Platt)।

Features (≈২৫–৩০টি):

| Group | Feature |
| --- | --- |
| Semantic | cosine(title), cosine(lead), cosine(summary), max over exemplars, cross-encoder score |
| Lexical | BM25 score, number overlap, rare-token overlap |
| Entity | IDF-weighted Jaccard, core-entity coverage, role/person match, unlinked entity count |
| Event | event\_type match, phase match, action-lemma match, polarity match |
| Time/Place | event\_time gap (precision-aware), location hierarchy distance |
| Story-aware | anchor similarity, story cohesion after add, story size, source already in story |
| Meta | category, outlet pair, article length, quality flag |

Loss/weights: false-merge-এ বেশি cost (যেমন ৫×)। Category-ভিত্তিক calibration (রাজনীতি, খেলা, অপরাধ আলাদা threshold)।

**Stage C — Judge (শুধু uncertain band, \~৫–১০% article):**

- Cross-encoder বা NLI-style model: “এই দুটি কি একই নির্দিষ্ট ঘটনা?”
- তারপরও অনিশ্চিত হলে LLM judge: structured prompt, দুই event signature + evidence spans, output `{relation, confidence, reason}`। Prompt version-ed; golden set-এ regression test।

### 6.2 Relation Types (v1-এর “মিল/অমিল”-এর বদলে)

| Relation | অর্থ | ফল |
| --- | --- | --- |
| `SAME_EVENT` | একই ঘটনার রিপোর্ট | Story-তে assign |
| `UPDATE_OF` | একই ঘটনার নতুন তথ্য/সংশোধন | Assign + timeline entry |
| `CORRECTION` | স্পষ্ট retraction/correction | Assign + conflict flag |
| `REACTION_TO` | ঘটনার প্রতিক্রিয়া | **আলাদা Story**, parent link |
| `FOLLOW_UP` | পরবর্তী ঘটনা/ফলাফল | আলাদা Story, parent link |
| `BACKGROUND` | প্রেক্ষাপট | আলাদা Story বা Topic link |
| `RELATED_TOPIC` | শুধু বিষয় এক | Topic group-এ |
| `DIFFERENT` | সম্পর্কহীন | কিছু না |

এর ফলে “বাজেট ঘোষণা / বিরোধী দলের প্রতিক্রিয়া / বাস্তবায়ন সিদ্ধান্ত” আলাদা Story থাকে কিন্তু **Story Relationship Graph**-এ যুক্ত — v1-এর Section 13-A এখন core।

### 6.3 Contradiction Handling (পুনর্লিখিত)

- Contradiction একটি **feature + route signal**, auto-split নয়।
- polarity opposite + একই subject/object → judge-এ পাঠাও: `CORRECTION/UPDATE_OF` নাকি `DIFFERENT`?
- Explicit marker (“সংশোধনী”, “ভুল তথ্য”, “প্রত্যাহার”) → `CORRECTION` সম্ভাবনা বাড়ায়।
- বিরোধ নিষ্পত্তি না হলে REVIEW।

### 6.4 Decision Engine

```
scores = rank(candidates by calibrated P(same_event))
top, second = scores[0], scores[1]

if top.p >= T_high[category] and (top.p - second.p) >= margin and no_hard_conflict:
    ASSIGN(top)
elif top.p <= T_low[category] and all candidates below:
    NEW_STORY
elif relation in {REACTION_TO, FOLLOW_UP, BACKGROUND}:
    NEW_STORY + LINK(parent=top)
else:
    REVIEW (reasons: ambiguous_top2 | contradiction | low_quality | drift_guard)
```

- **Margin rule:** দুই story প্রায় সমান score পেলে অটো-assign নয় (merge-candidate হতে পারে)।
- **Idempotent:** একই article আবার এলে একই `decision_version`-এর সঙ্গে একই ফল।
- সব decision `story_matches`-এ: top-N candidate, প্রতিটির feature vector, model\_version, threshold\_version, reason codes।

---

## 7. Cluster Maintenance: Merge, Split, Re-clustering

Online assignment greedy, তাই ভুল অনিবার্য। Offline maintenance সেটি ঠিক করে।

### 7.1 Offline Re-clustering

- প্রতি ঘণ্টায় শেষ ৭২ ঘণ্টার story/article নিয়ে **correlation clustering** বা constrained HAC (average-linkage, single-linkage নয়)।
- Pairwise probability থেকে must-link / cannot-link constraint; মানুষের review-করা সিদ্ধান্ত **hard constraint**, মেশিন সেটি উল্টাতে পারবে না।
- ফল সরাসরি apply হয় না; **proposal** (`merge_proposal`, `split_proposal`) তৈরি হয় এবং confidence অনুযায়ী auto-apply বা review।

### 7.2 Merge

1. দুটি story-র exemplar cross-similarity ও core-entity overlap যাচাই।
2. Survivor = পুরোনো story ID; অন্যটি `merged_into` পয়েন্টার পায়।
3. Article assignment history বজায়; `story_articles`-এ পুরোনো row `valid_to` পায়, নতুন row `valid_from`।
4. পুরোনো story URL 301 redirect।
5. Audit log: কারণ, actor (auto/human), before/after snapshot।

### 7.3 Split

1. Trigger: cohesion drop, drift guard, মানুষের রিপোর্ট।
2. Story-র article নিয়ে sub-clustering; সবচেয়ে বড় ভাগ পুরোনো ID রাখে, বাকিরা নতুন ID।
3. Timeline ও insight নতুন করে হিসাব (derived data, source of truth নয়)।
4. User-visible: follow/bookmark করা ইউজারকে বড় অংশে রাখা হয়, ছোট অংশ “সম্পর্কিত” হিসেবে দেখায়।

**নিয়ম:** Merge/split কখনো article মুছে না; শুধু assignment version বদলায়।

---

## 8. Story Lifecycle (concrete rules)

```
NEW -> ACTIVE -> DEVELOPING -> QUIET -> ARCHIVED
              ^______________|   (revive on new article)
```

| State | Enter condition | Exit condition |
| --- | --- | --- |
| **NEW** | প্রথম article | ২য় স্বতন্ত্র independence-group article বা ৬ ঘণ্টা |
| **ACTIVE** | ≥২ স্বতন্ত্র source | নতুন তথ্য ধরা পড়লে DEVELOPING; ৬ ঘণ্টা নতুন article না এলে QUIET |
| **DEVELOPING** | নতুন কোনো key fact, সংখ্যা পরিবর্তন, CORRECTION, বা নতুন phase | ৩ ঘণ্টা নতুন তথ্য না এলে ACTIVE/QUIET |
| **QUIET** | category-ভিত্তিক নিষ্ক্রিয়তা (breaking: ১২ ঘণ্টা, policy: ৭২ ঘণ্টা) | নতুন matching article এলে ACTIVE/DEVELOPING |
| **ARCHIVED** | QUIET ৭ দিন (configurable) | revive শুধু strong match হলে |

- **DEVELOPING সনাক্তকরণ:** New Information Detector (§9.2) থেকে `novelty_score` ≥ threshold।
- Archived story-ও retrieval index-এ থাকে (cold tier), যাতে বহুদিন পরের follow-up ধরা যায়।
- State transition প্রতিবার event হিসেবে লগ।

---

## 9. Story Information Intelligence

### 9.1 Claim-centric Model

আগের প্রস্তাবে article-স্তরে তুলনা ছিল। এখন **claim-স্তরে**:

- Story-র সব article-এর claim গুলো **claim cluster**-এ ভাগ (একই fact = এক cluster)।
- প্রতিটি claim cluster-এ: কোন source, কখন, কী ভাষায়, কোন attribution।
- `claim_clusters` ও `claim_mentions` টেবিল।

### 9.2 চারটি Engine

| Engine | লজিক |
| --- | --- |
| **Common Info** | যে claim cluster-এ ≥২ স্বতন্ত্র independence-group আছে |
| **New Info Detector** | নতুন article-এর claim যা কোনো বিদ্যমান cluster-এ পড়ে না; কোন source প্রথম বলেছে (first\_reported\_by) |
| **Perspective Comparison** | claim-এর `attribution_type` ও speaker দিয়ে: সরকার, বিরোধী, বিশেষজ্ঞ, প্রত্যক্ষদর্শী, জনপ্রতিক্রিয়া। outlet-কে রাজনৈতিক লেবেল দেওয়া হবে না |
| **Conflict Detector** | একই (entity, attribute) বা (event, number) এ ভিন্ন মান; typed conflict: `number`, `time`, `location`, `attribution`, `causal`, `status` |

### 9.3 Conflict Presentation

dekhi কখনো “সঠিক” ঘোষণা করে না। দেখাবে: কে কী বলছে, কখন প্রকাশ, মূল উৎস (যেমন পুলিশ/হাসপাতাল) উল্লেখ থাকলে সেটি, এবং **verification\_status**: `unverified | official_confirmed | disputed | corrected`।

### 9.4 LLM Guardrails

- প্রতিটি generated sentence-এর পাশে source article ID ও span (citation)।
- Post-generation **verifier**: citation span-এ বক্তব্য সত্যিই আছে কিনা NLI/string-match দিয়ে যাচাই; ব্যর্থ হলে sentence বাদ।
- সংখ্যা/তারিখ/নাম LLM থেকে নয়, extracted structured field থেকে বসানো (template slot-filling)।
- Summary ছোট রাখা; “অনুমান”, “সম্ভবত”-জাতীয় সংযোজন নিষিদ্ধ।

---

## 10. Story Ranking Engine

### 10.1 Signals (সব \[0,1\]-এ normalize, category-wise percentile)

| Signal | সংজ্ঞা |
| --- | --- |
| **C** Coverage | **independence-group**-এর সংখ্যা (syndicated কপি ১টি) |
| **D** Diversity | outlet type/ownership/region ভিন্নতার entropy |
| **T** Recency | `exp(-Δt / τ_category)`, last meaningful update থেকে |
| **U** Update velocity | শেষ N ঘণ্টায় নতুন independent article ও novelty |
| **E** Engagement | ক্লিক, read-time, save (bot-filtered, smoothed) |
| **K** Category weight | breaking/public-interest বুস্ট; সম্পাদকীয় নীতি অনুযায়ী |
| **Q** Quality | extraction quality, source reliability tier |

`R = wC·C + wD·D + wT·T + wU·U + wE·E + wK·K + wQ·Q`

### 10.2 Safeguards

- **Anti-gaming:** এক outlet-এর follow-up ফ্লাড coverage বাড়ায় না।
- **Engagement cold-start:** নতুন story-র E নির্ভরযোগ্য না হলে prior দিয়ে smoothing (Bayesian)।
- **Clickbait penalty নয়, quality gate:** শিরোনাম-বডি mismatch ধরার জন্য আলাদা signal।
- **Diversity re-ranking:** feed-এ একই topic থেকে অতি-কেন্দ্রীভূত হওয়া ঠেকাতে MMR।
- Weight শুরুতে hand-set; পরে online experiment (interleaving) ও editorial feedback দিয়ে tune।

---

## 11. Review Queue Operations

| বিষয় | সিদ্ধান্ত |
| --- | --- |
| **কে রিভিউ করে** | প্রশিক্ষিত editor/annotator (প্রাথমিকভাবে ২–৩ জন) |
| **Queue prioritization** | story rank × uncertainty × user impact; breaking আগে |
| **SLA** | breaking ১৫ মিনিট, সাধারণ ৪ ঘণ্টা |
| **Pending অবস্থায় ইউজার কী দেখে** | article নিজের আলাদা card; “সম্ভাব্য সম্পর্কিত” সূক্ষ্ম hint; কখনো ভুল merge দেখানো নয় |
| **Review UI** | দুই পাশে article, shared/different entity, feature breakdown, বিকল্প candidate, এক-ক্লিক Assign/New/Link |
| **Feedback loop** | প্রতিটি সিদ্ধান্ত labeled pair হয়ে training data-তে যায় (active learning: সবচেয়ে অনিশ্চিত নমুনা আগে) |
| **Quality control** | ১০% double-review, inter-annotator agreement (Cohen’s κ) ট্র্যাক |
| **Backlog policy** | queue সীমা পেরোলে auto-fallback: NEW\_STORY (conservative), merge পরে |

---

## 12. Database Schema (PostgreSQL + pgvector)

### 12.1 Core টেবিল

```sql
CREATE TABLE sources (
  id uuid PRIMARY KEY, name text, domain text UNIQUE, language text,
  reliability_tier smallint, owner_group text, is_wire_agency boolean DEFAULT false
);

CREATE TABLE articles (
  id uuid PRIMARY KEY, source_id uuid REFERENCES sources,
  canonical_url text UNIQUE, content_hash bytea, simhash bigint,
  title text, body text, published_at timestamptz, updated_at timestamptz,
  category text, language text, quality text,
  independence_group_id uuid, origin_article_id uuid,
  ingest_version int, created_at timestamptz DEFAULT now()
);

CREATE TABLE article_versions (
  id uuid PRIMARY KEY, article_id uuid REFERENCES articles,
  version int, title text, body text, content_hash bytea, captured_at timestamptz
);

CREATE TABLE entities (
  id uuid PRIMARY KEY, type text, canonical_bn text, canonical_en text, wikidata_id text
);
CREATE TABLE entity_aliases (
  entity_id uuid REFERENCES entities, alias text, lang text, confidence real,
  PRIMARY KEY (entity_id, alias)
);
CREATE TABLE entity_roles (          -- time-bound পদবি
  entity_id uuid, role text, org_id uuid, valid_from date, valid_to date
);

CREATE TABLE article_entities (
  article_id uuid, entity_id uuid NULL, surface text, type text,
  link_confidence real, mention_count int, in_lead boolean
);

CREATE TABLE article_embeddings (
  article_id uuid, kind text,         -- title | lead | full | summary
  model_version text, embedding vector(1024),
  PRIMARY KEY (article_id, kind, model_version)
);
CREATE INDEX ON article_embeddings USING hnsw (embedding vector_cosine_ops);

CREATE TABLE events (                -- article-এর event signature
  article_id uuid PRIMARY KEY, event_type text, event_phase text,
  subject jsonb, action jsonb, object jsonb, location jsonb,
  event_time timestamptz, event_time_precision text,
  numbers jsonb, evidence jsonb, extractor_version text, confidence real
);

CREATE TABLE claims (
  id uuid PRIMARY KEY, article_id uuid, text text, speaker_entity_id uuid,
  attribution_type text, attribute_key text, value jsonb, span int4range
);
```

### 12.2 Story টেবিল

```sql
CREATE TABLE stories (
  id uuid PRIMARY KEY, state text, category text,
  anchor_event jsonb, title text, summary text,
  cohesion real, article_count int, independence_count int,
  first_seen timestamptz, last_article_at timestamptz, last_meaningful_update_at timestamptz,
  merged_into uuid NULL, needs_review boolean DEFAULT false, version int
);

CREATE TABLE story_articles (        -- temporal assignment
  story_id uuid, article_id uuid,
  confidence real, method text, decision_id uuid,
  assignment_version int, valid_from timestamptz, valid_to timestamptz NULL,
  PRIMARY KEY (article_id, valid_from)
);
CREATE UNIQUE INDEX one_active_assignment ON story_articles(article_id) WHERE valid_to IS NULL;

CREATE TABLE story_embeddings (story_id uuid, exemplar_idx int, embedding vector(1024), source_article_id uuid);
CREATE TABLE story_entities (story_id uuid, entity_id uuid, role text, weight real); -- core | peripheral

CREATE TABLE story_relations (
  from_story uuid, to_story uuid, relation text,   -- REACTION_TO | FOLLOW_UP | BACKGROUND | RELATED_TOPIC
  confidence real, created_by text, created_at timestamptz
);

CREATE TABLE topics (id uuid PRIMARY KEY, name_bn text, name_en text, parent_id uuid);
CREATE TABLE story_topics (story_id uuid, topic_id uuid, confidence real);

CREATE TABLE story_timeline (
  id uuid PRIMARY KEY, story_id uuid, occurred_at timestamptz, kind text,
  description text, source_article_ids uuid[], derived_from_version int
);

CREATE TABLE claim_clusters (id uuid PRIMARY KEY, story_id uuid, canonical_text text, attribute_key text, status text);
CREATE TABLE claim_mentions (cluster_id uuid, claim_id uuid, article_id uuid, first_reported boolean);
CREATE TABLE story_conflicts (id uuid PRIMARY KEY, story_id uuid, conflict_type text, attribute_key text, values jsonb, verification_status text);
CREATE TABLE story_insights (id uuid PRIMARY KEY, story_id uuid, kind text, payload jsonb, generator_version text, created_at timestamptz);
```

### 12.3 Decision, Review, Audit

```sql
CREATE TABLE story_matches (          -- প্রতিটি article × candidate
  decision_id uuid, article_id uuid, story_id uuid, rank int,
  p_same real, features jsonb, relation text,
  model_version text, threshold_version text, retrieved_by text[]
);
CREATE TABLE decisions (
  id uuid PRIMARY KEY, article_id uuid, outcome text,  -- ASSIGN | NEW | LINK | REVIEW
  chosen_story_id uuid, reason_codes text[], explanation text,
  decision_version int, created_at timestamptz
);
CREATE TABLE review_queue (
  id uuid PRIMARY KEY, decision_id uuid, priority real, reason text,
  status text, assigned_to uuid, due_at timestamptz, resolved_at timestamptz, resolution jsonb
);
CREATE TABLE story_audit_logs (       -- append-only
  id bigserial PRIMARY KEY, story_id uuid, action text, actor text,
  before jsonb, after jsonb, reason text, created_at timestamptz DEFAULT now()
);
CREATE TABLE labels (                 -- ground truth
  pair_a uuid, pair_b uuid, label text, annotator uuid, round int, is_hard_negative boolean
);
CREATE TABLE outbox (id bigserial PRIMARY KEY, topic text, payload jsonb, created_at timestamptz, published_at timestamptz);
```

**নিয়ম:** `story_audit_logs` ও `decisions`-এ UPDATE/DELETE নিষিদ্ধ (DB trigger বা revoke)।

---

## 13. Pipeline, Queues, Reliability

### 13.1 Queue Topology (BullMQ + Redis)

| Queue | কাজ | Concurrency | Retry |
| --- | --- | --- | --- |
| `ingest` | normalize + dedup | high | 5, exponential |
| `understand` | NER, event, embedding | GPU/CPU-bound | 3 |
| `match` | retrieval + scoring + decision | per-story lock | 3 |
| `judge` | LLM judge | rate-limited | 2 + circuit breaker |
| `analyze` | claims, insights, timeline | medium | 3 |
| `rank` | ranking refresh | debounced | 2 |
| `maintenance` | re-cluster, merge/split | low | 1 |
| `dlq` | ব্যর্থ job | manual | — |

### 13.2 Concurrency নিয়ম

- **Story-level lock** (PG advisory lock): একই story-তে একসাথে দুই article assign হয়ে state corrupt না করে।
- একই ঘটনার দুটি article একই সময়ে এলে NEW\_STORY race: **“story creation by anchor key” lock** (event\_type + core entities + ঘণ্টা-bucket) দিয়ে ডুপ্লিকেট story ঠেকানো; বাকি পড়লে merge proposal ধরবে।

### 13.3 Reliability Patterns

- **Transactional outbox:** DB লেখা ও event publish একই transaction-এ।
- **Idempotency key:** `article_id + stage + version`।
- **Stage-wise status** `articles.pipeline_state` থেকে resume।
- **Degraded modes:** LLM ডাউন হলে Stage C বাদ, uncertain → REVIEW; embedding service ডাউন হলে BM25+entity-only।
- **Backpressure:** queue depth বেশি হলে analysis/ranking পিছিয়ে, matching অগ্রাধিকার।
- **Reprocessing:** model\_version বদলালে shadow রান → compare → cutover (§15)।

---

## 14. Technology Stack ও Module Layout

| Component | পছন্দ |
| --- | --- |
| Core API/workers | Node.js + TypeScript + Fastify |
| DB | PostgreSQL 16 + pgvector (HNSW) |
| Text search | PG FTS শুরুতে; স্কেলে OpenSearch |
| Queue | BullMQ + Redis |
| NLP sidecar | Python (FastAPI) — NER, embedding, cross-encoder, scorer inference |
| Scorer | LightGBM + calibration, ONNX export |
| LLM | কেবল Stage C, event fallback, summary/insight; provider abstraction |
| Object storage | raw HTML ও snapshot |
| Observability | OpenTelemetry, Prometheus, Grafana, structured logs |
| Experiment tracking | MLflow বা সমতুল্য |

```
backend/src/
  ingestion/  normalization/  deduplication/ (+ syndication/)
  understanding/ { entities, events, claims, embeddings }
  retrieval/ { vector, bm25, entity, temporal, fusion }
  story-intelligence/ { state, matching, scorer, judge, decision, clustering, lifecycle, merge-split, audit, relations }
  story-analysis/ { common, new-info, perspectives, conflicts, summary, verifier }
  ranking/  timeline/  review/  evaluation/
  database/  queues/  api/  config/ (thresholds, prompts — versioned)
```

নীতি: modules একে অপরের শুধু public interface ব্যবহার করে (lint rule); পরে যেকোনো module আলাদা সার্ভিসে সরানো যাবে।

---

## 15. Evaluation, Experimentation, Quality

### 15.1 Dataset

- **Gold set:** ৫,০০০+ article, event অনুযায়ী মানুষ-লেবেল।
- **Hard negatives বাধ্যতামূলক:** একই topic/entity, ভিন্ন event; একই event, ভিন্ন phase; ঘোষণা বনাম বাতিল।
- **Stratified:** category, source, দৈর্ঘ্য, breaking/ধীর ঘটনা।
- ডুয়াল-অ্যানোটেশন; Cohen’s κ ≥ 0.8 লক্ষ্য; মতভেদ adjudication।
- **Frozen test set** কখনো training-এ নয়; আলাদা **time-split** (ভবিষ্যৎ সপ্তাহ) সঠিক generalization মাপতে।

### 15.2 Metrics

| স্তর | Metric |
| --- | --- |
| Retrieval | Candidate Recall@15, MRR |
| Pairwise | Precision, Recall, F1, PR-AUC, calibration (ECE) |
| Cluster | B-Cubed P/R/F1, V-measure, ARI |
| Safety | **False Merge Rate (প্রধান KPI)**, False Split Rate |
| Ops | review rate, auto-decision rate, latency p50/p95/p99 |
| Analysis | claim-precision, conflict-detection P/R, citation-faithfulness |
| Product | feed CTR, “কেন একসাথে?” ফিডব্যাক, user-reported wrong-grouping rate |

### 15.3 Gates ও Targets (প্রাথমিক, ডেটা দেখে ঠিক হবে)

- False Merge Rate (pairwise) ≤ 1% অটো-assign-এ।
- B-Cubed F1 ≥ 0.90; Candidate Recall@15 ≥ 98%।
- Review rate ≤ 10%; Stage C (LLM) ব্যবহার ≤ 10%।
- Citation-faithfulness ≥ 98% (summary-তে)।

### 15.4 Rollout Process

1. **Offline:** golden set + time-split।
2. **Shadow mode:** নতুন model লাইভ ট্রাফিকে চলে কিন্তু ফল প্রকাশ হয় না; পুরোনো সঙ্গে diff।
3. **Canary:** ৫–১০% সোর্স/ক্যাটাগরিতে।
4. **Cutover** + instant rollback (versioned config)।
5. **CI regression:** golden pairs ও LLM-prompt tests, ব্যর্থ হলে deploy বন্ধ।

### 15.5 Continuous Improvement

- Review queue ও user report থেকে active learning; সাপ্তাহিক retrain।
- Drift monitoring: embedding distribution, entity-unlinked rate, score distribution, per-source review rate।
- Error taxonomy ড্যাশবোর্ড: কোন ধরনের ভুল (chain, phase confusion, number mismatch, syndication) বেশি।

---

## 16. Operations, Cost, Security, Legal

### 16.1 Cost ও Latency Budget (প্রতি article)

| ধাপ | আনুমানিক |
| --- | --- |
| Normalize + dedup | < 100 ms |
| NER + embedding | < 1 s |
| Event extraction (small model) | < 1.5 s; \~১৫–২৫% fallback LLM-এ |
| Retrieval | < 200 ms |
| Scoring | < 100 ms |
| Judge | \~৫–১০% article, async |

Per-article token ও GPU cost ড্যাশবোর্ডে; দৈনিক budget alarm।

### 16.2 Security ও Compliance

- Secrets manager; scraper-এ rate limit, `robots.txt` সম্মান, user-agent ঘোষণা।
- **কপিরাইট:** পূর্ণ লেখা পুনঃপ্রকাশ নয়; শিরোনাম, সংক্ষিপ্ত অংশ ও মূল সোর্সে লিংক; সংক্ষিপ্তসার নিজস্ব ভাষায়। সোর্সের সঙ্গে চুক্তি/অনুমতি পর্যালোচনা।
- PII: ব্যবহারকারী ইঞ্জেজমেন্ট লগ আলাদা, retention policy।
- Audit log tamper-evident (hash-chain ঐচ্ছিক)।

### 16.3 Observability

- প্রতিটি article-এর trace (ingest → decision) এক trace ID-তে।
- Alerts: extractor ব্রেক, queue lag, review backlog, false-merge feedback spike, LLM error rate।
- “Explain this grouping” ইন্টারনাল টুল: decision\_id দিয়ে সম্পূর্ণ কারণ।

---

## 17. Product-facing Explainability

- Story card-এ: “কেন এই খবরগুলো একসাথে?” (শেয়ার্ড entity, ঘটনার সময়, একই action)।
- ইউজার রিপোর্ট বাটন: “ভুল গ্রুপিং” → সরাসরি review queue (উচ্চ অগ্রাধিকার)।
- Conflict ভিউ: টেবিল আকারে source বনাম মান, verification\_status সহ।
- Timeline: প্রতিটি এন্ট্রির পাশে source ও সময়।

---

## 18. Roadmap (Exit Criteria সহ)

| Milestone | Deliverable | Exit criteria |
| --- | --- | --- |
| **M0** | Gold dataset ও annotation guideline, eval harness | κ ≥ 0.8, baseline রিপোর্ট |
| **M1** | Normalization + 3-স্তর dedup + syndication | Dedup precision ≥ 99% |
| **M2** | NER + entity KB + event extraction + embeddings | Entity F1, event-field F1 লক্ষ্য পূরণ |
| **M3** | Hybrid retrieval + RRF | Recall@15 ≥ 98% |
| **M4** | Matching (rules + learned scorer + decision) + story state + drift guard | False Merge ≤ 1%, B-Cubed F1 ≥ 0.90 |
| **M5** | Lifecycle, timeline, merge/split, review queue/UI, relations | Shadow-mode এ স্থিতিশীল |
| **M6** | Claims, new-info, conflicts, perspectives, verifier | Citation-faithfulness ≥ 98% |
| **M7** | Ranking, feed, explainability UI | A/B-তে engagement উন্নতি |
| **M8** | Relationship graph, knowledge graph, multilingual | ঐচ্ছিক বিস্তার |

**সুপারিশ:** M0 থেকেই evaluation harness বানাও; এটি ছাড়া কোনো M-এর সাফল্য মাপা যাবে না। M1–M4 নিখুঁত না হওয়া পর্যন্ত M6 শুরু কোরো না।

---

## 19. Risk Register

| ঝুঁকি | প্রভাব | প্রতিকার |
| --- | --- | --- |
| Chain-drift (A\~B\~C) | ভুল merge | anchor check, average-linkage, cohesion guard |
| Phase confusion (ঘোষণা/প্রতিক্রিয়া) | ভুল merge | event\_phase feature, relation types |
| Wire-copy স্বাধীনতার ভ্রম | বিকৃত ranking | syndication detector, independence group |
| বাংলা NER দুর্বলতা | কম recall | gazetteer + fine-tune + unlinked tolerance |
| LLM hallucination | ভুল তথ্য | structured slots, span evidence, verifier |
| LLM খরচ/latency | বাজেট ভঙ্গ | cascade, cache, small model |
| Threshold decay | মান কমে যাওয়া | সাপ্তাহিক calibration, drift monitor |
| Extractor ভাঙা | ডেটা ঘাটতি | health monitor, adapter tests |
| Reviewer bottleneck | backlog | prioritization, conservative fallback, active learning |
| আইনি/কপিরাইট | ব্যবসায়িক ঝুঁকি | link-out, snippet-only, চুক্তি |

---

## 20. সংক্ষেপে চূড়ান্ত সিদ্ধান্ত

| বিষয় | সিদ্ধান্ত |
| --- | --- |
| Unit of clustering | Event (phase-aware), Topic নয় |
| Matching | Rules → learned calibrated scorer → judge, false-merge-weighted |
| Story representation | Anchor + core entities + multi-exemplar vectors + drift guard |
| Relations | SAME / UPDATE / CORRECTION / REACTION / FOLLOW\_UP / BACKGROUND |
| Independence | Syndication-aware coverage ও ranking |
| Analysis | Claim-centric, citation-verified, conflict typed |
| History | Temporal assignment + append-only audit |
| Operations | Idempotent, versioned, shadow-deployed |
| Quality | Gold set + hard negatives + False Merge Rate KPI |
| Architecture | Modular monolith + Python NLP sidecar |
