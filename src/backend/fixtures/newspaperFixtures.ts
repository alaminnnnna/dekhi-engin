import { BANGLADESH_NEWSPAPER_SEEDS } from '../sources/bangladeshNewspapers.ts';
import type { ImageProbeResult } from '../compliance/ResourceFetcher.ts';

export interface FixtureResource {
  url: string;
  status: number;
  body: string;
  etag?: string;
  lastModified?: string;
}

const ARTICLE_PAGES: Record<string, { status: number; html: string; etag: string; lastModified: string }> = {
  'https://prothomalo.com/bangladesh/energy/bd-new-energy-policy-2026': {
    status: 200,
    etag: '"pa-energy-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 02:30:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা - প্রথম আলো</title>
      <link rel="canonical" href="https://www.prothomalo.com/bangladesh/energy/bd-new-energy-policy-2026" />
      <meta property="og:title" content="বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য" />
      <meta property="og:image" content="https://media.prothomalo.com/prothomalo-bangla/2026-11/energy-policy-hero-og.jpg" />
      <meta name="twitter:image" content="https://media.prothomalo.com/prothomalo-bangla/2026-11/energy-policy-tw.jpg" />
      <meta property="article:section" content="জ্বালানি ও অর্থনীতি" />
      <meta property="article:published_time" content="2026-11-29T08:30:00+06:00" />
      <meta property="article:tag" content="জ্বালানি নীতি" />
      <meta property="article:tag" content="নবায়নযোগ্য বিদ্যুৎ" />
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "NewsArticle",
            "headline": "বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য",
            "datePublished": "2026-11-29T08:30:00+06:00",
            "image": {
              "@type": "ImageObject",
              "url": "https://media.prothomalo.com/prothomalo-bangla/2026-11/energy-policy-main-ld.jpg",
              "width": 1200,
              "height": 675
            }
          }
        ]
      }
      </script>
    </head><body>
      <header>
        <img src="/assets/prothomalo-logo.png" class="site-logo" alt="Prothom Alo Logo" />
      </header>
      <article>
        <div class="category-name">জ্বালানি</div>
        <h1 class="IiRps">বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য</h1>
        <div class="author-name">নিজস্ব প্রতিবেদক, ঢাকা</div>
        <figure class="story-featured-image">
          <picture>
            <source srcset="/media/2026/11/energy-policy-640.jpg 640w, /media/2026/11/energy-policy-1280.jpg 1280w" />
            <img src="/media/2026/11/energy-policy-640.jpg" alt="বিদ্যুৎ ও জ্বালানি মন্ত্রণালয়ের সংবাদ সম্মেলন" width="1280" height="720" />
          </picture>
          <figcaption>ঢাকায় জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা অনুষ্ঠানে বক্তব্য রাখছেন জ্বালানি উপদেষ্টা</figcaption>
          <span class="photo-credit">ছবি: প্রথম আলো</span>
        </figure>
        <div class="story-content">
          <p>বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয় আগামী ২০৩০ সালের মধ্যে মোট বিদ্যুৎ উৎপাদনের ৩০ শতাংশ নবায়নযোগ্য উৎস থেকে আনার লক্ষ্য নিয়ে নতুন জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা করেছে। গতকাল ঢাকায় এক সংবাদ সম্মেলনে জ্বালানি উপদেষ্টা ড. মুহাম্মদ ফাওজুল কবির খান এই নীতির বিস্তারিত তুলে ধরেন।</p>
          <h2>সৌর ও বায়ুবিদ্যুতে কর ছাড়ের প্রস্তাব</h2>
          <p>নতুন নীতিতে এলএনজি আমদানির ওপর নির্ভরতা কমিয়ে সৌর ও বায়ুবিদ্যুৎ প্রকল্পে বেসরকারি বিনিয়োগে বিশেষ কর ছাড়ের প্রস্তাব করা হয়েছে। পাশাপাশি বাংলাদেশ এনার্জি রেগুলেটরি কমিশন (বিইআরসি) প্রতি তিন মাস পরপর জ্বালানি মূল্য সমন্বয়ের নতুন ফর্মুলা বাস্তবায়ন করবে।</p>
          <figure>
            <img data-src="//images.prothomalo.com/solar-plant-chart.jpg" alt="নবায়নযোগ্য বিদ্যুৎ উৎপাদন লক্ষ্যমাত্রা" width="900" height="540" />
            <figcaption>২০৩০ সাল নাগাদ সৌর ও বায়ুবিদ্যুৎ সম্প্রসারণ পরিকল্পনা</figcaption>
            <cite>গ্রাফিক্স: প্রথম আলো</cite>
          </figure>
          <blockquote>জ্বালানি নিরাপত্তা নিশ্চিত করতে আমদানি নির্ভরতা কমিয়ে দেশীয় নবায়নযোগ্য উৎস ও গ্যাস অনুসন্ধানে সর্বোচ্চ অগ্রাধিকার দেওয়া হচ্ছে।</blockquote>
          <ul>
            <li>২০৩০ সালের মধ্যে ৩০ শতাংশ নবায়নযোগ্য বিদ্যুৎ উৎপাদন</li>
            <li>বেসরকারি সৌর বিদ্যুৎকেন্দ্রে ১০ বছরের কর অবকাশ</li>
            <li>বিইআরসির ত্রৈমাসিক স্বয়ংক্রিয় মূল্য সমন্বয় ফর্মুলা</li>
          </ul>
          <p>মন্ত্রণালয়ের তথ্য অনুযায়ী, ২০২৬-২৭ অর্থবছরে এই খাতে ৪,৫০০ কোটি টাকার সবুজ তহবিল গঠন করা হবে।</p>
          <p>বিশেষজ্ঞরা মনে করছেন, সঞ্চালন ও বিতরণ ব্যবস্থার আধুনিকায়ন ছাড়া নবায়নযোগ্য বিদ্যুতের এই লক্ষ্যমাত্রা অর্জন কঠিন হবে।</p>
          <p class="more-stories">আরও পড়ুন: দেশের বিদ্যুৎ খাতে সংস্কার।</p>
          <div class="author-bio-card">
            <img src="/assets/author-avatar-reporter.jpg" class="author-photo" alt="প্রতিবেদকের ছবি" />
            <img src="/assets/prothomalo-logo.png" class="site-logo" alt="Prothom Alo Logo" />
          </div>
          <div class="related-news">
            <img src="/thumbs/related-power-grid.jpg" alt="সম্পর্কিত খবর" />
          </div>
        </div>
      </article>
    </body></html>`,
  },
  'https://prothomalo.com/economy/dhaka-metro-rail-new-schedule-2026': {
    status: 200,
    etag: '"pa-metro-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 03:15:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>মেট্রোরেলের নতুন সময়সূচি ও ভাড়া সমন্বয় প্রস্তাব - প্রথম আলো</title>
      <meta property="og:image" content="https://media.prothomalo.com/metro-rail-peak-hour.jpg" />
      <meta property="article:section" content="অর্থনীতি" />
      <meta property="article:published_time" content="2026-11-29T09:15:00+06:00" />
    </head><body>
      <article>
        <h1 class="IiRps">মেট্রোরেলের নতুন সময়সূচি ও ভাড়া সমন্বয় প্রস্তাব জমা দিল ডিএমটিসিএল</h1>
        <div class="author-name">নিজস্ব প্রতিবেদক</div>
        <div class="story-content">
          <p>ঢাকা ম্যাস ট্রানজিট কোম্পানি লিমিটেড (ডিএমটিসিএল) উত্তরা-মতিঝিল রুটে পিক আওয়ারে প্রতি ৫ মিনিট পরপর ট্রেন চালানোর নতুন সময়সূচি প্রস্তাব করেছে।</p>
          <p>একই সঙ্গে শিক্ষার্থী ও প্রবীণ নাগরিকদের জন্য ২৫ শতাংশ ভাড়া ছাড়ের সুপারিশ সড়ক পরিবহন ও সেতু মন্ত্রণালয়ে পাঠানো হয়েছে।</p>
          <p>নতুন সময়সূচি কার্যকর হলে দৈনিক যাত্রী পরিবহন সক্ষমতা ৪ লাখ থেকে বেড়ে ৫ লাখ ২০ হাজারে উন্নীত হবে বলে জানিয়েছে কর্তৃপক্ষ।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://jugantor.com/economics/891024/energy-ministry-tariffs-berc': {
    status: 200,
    etag: '"jug-berc-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 04:10:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>জ্বালানি মূল্য পরিবর্তন ও বিইআরসির নতুন ফর্মুলা - যুগান্তর</title>
      <meta property="article:section" content="অর্থনীতি" />
      <meta property="article:published_time" content="2026-11-29T10:10:00+06:00" />
      <meta property="og:image" content="https://www.jugantor.com/assets/news_photos/2026/11/berc-tariff-formula.jpg" />
    </head><body>
      <article>
        <h1 class="news-title">নতুন জ্বালানি নীতি বাস্তবায়নে বিইআরসির মূল্য সমন্বয় ফর্মুলা চূড়ান্ত</h1>
        <div class="reporter-name">অর্থনৈতিক প্রতিবেদক, ঢাকা</div>
        <figure class="news-featured-img">
          <img data-lazy-src="/assets/news_photos/2026/11/berc-hearing-hall.jpg" alt="বিইআরসি কার্যালয়ে সংবাদ ব্রিফিং" width="1000" height="600" />
          <figcaption>বিইআরসি কার্যালয়ে স্বয়ংক্রিয় মূল্য সমন্বয় কাঠামো উপস্থাপন</figcaption>
          <span class="img-credit">ছবি: যুগান্তর</span>
        </figure>
        <div class="news-content">
          <p>বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয়ের ঘোষিত নতুন জ্বালানি নীতি বাস্তবায়নের অংশ হিসেবে বাংলাদেশ এনার্জি রেগুলেটরি কমিশন (বিইআরসি) স্বয়ংক্রিয় জ্বালানি মূল্য পরিবর্তন ফর্মুলা চূড়ান্ত করেছে।</p>
          <p>নতুন এই ব্যবস্থায় আন্তর্জাতিক বাজারে অপরিশোধিত তেলের দাম ব্যারেলপ্রতি ৫ ডলার কমলে দেশের বাজারে ডিজেল ও কেরোসিনের দাম লিটারপ্রতি ৪ টাকা কমানো হবে। তবে পেট্রোবাংলা জানিয়েছে, বকেয়া ভর্তুকি পরিশোধে ১,২০০ কোটি টাকা প্রয়োজন হবে।</p>
          <p>কনজ্যুমারস অ্যাসোসিয়েশন অব বাংলাদেশ (ক্যাব) এই ফর্মুলায় গণশুনানি বাধ্যতামূলক করার দাবি জানিয়েছে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://jugantor.com/national/891030/bangladesh-bank-policy-rate': {
    status: 200,
    etag: '"jug-bb-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 01:45:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>বাংলাদেশ ব্যাংকের মুদ্রানীতি ও সুদের হার - যুগান্তর</title>
      <meta property="og:image" content="https://www.jugantor.com/assets/jugantor-logo.png" />
      <meta property="article:published_time" content="2026-11-29T07:45:00+06:00" />
    </head><body>
      <article>
        <h1 class="news-title">মূল্যস্ফীতি নিয়ন্ত্রণে নীতি সুদের হার অপরিবর্তিত রাখল বাংলাদেশ ব্যাংক</h1>
        <div class="reporter-name">যুগান্তর প্রতিবেদন</div>
        <div class="news-content">
          <p>বাংলাদেশ ব্যাংকের গভর্নর ড. আহসান এইচ মনসুর জানিয়েছেন, চলতি অর্থবছরের দ্বিতীয় প্রান্তিকে নীতি সুদের হার ১০ শতাংশে অপরিবর্তিত থাকবে।</p>
          <p>কেন্দ্রীয় ব্যাংকের হিসাবে, খাদ্য মূল্যস্ফীতি ৭ দশমিক ৮ শতাংশে নেমে এলেও বৈদেশিক মুদ্রার রিজার্ভ স্থিতিশীল রাখতে এই সতর্ক অবস্থান নেওয়া হয়েছে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://ittefaq.com.bd/704512/energy-policy-reaction-cab-cpd': {
    status: 200,
    etag: '"itt-cpd-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 06:20:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>নতুন জ্বালানি নীতি নিয়ে সিপিডি ও ক্যাবের প্রতিক্রিয়া - ইত্তেফাক</title>
      <meta property="og:image" content="https://www.ittefaq.com.bd/contents/uploads/2026/11/cpd-dialogue.jpg" />
      <meta property="article:published_time" content="2026-11-29T12:20:00+06:00" />
    </head><body>
      <article>
        <h1 class="title">জ্বালানি নীতির বাস্তবায়ন ও ভর্তুকি নিয়ে প্রশ্ন তুলল সিপিডি ও ক্যাব</h1>
        <div class="author">ইত্তেফাক রিপোর্ট</div>
        <div class="content_detail">
          <p>সরকার ঘোষিত নতুন জ্বালানি নীতি-২০২৬ কে স্বাগত জানালেও এর বাস্তবায়ন ও অর্থায়ন নিয়ে প্রশ্ন তুলেছে সেন্টার ফর পলিসি ডায়ালগ (সিপিডি) এবং কনজ্যুমারস অ্যাসোসিয়েশন অব বাংলাদেশ (ক্যাব)।</p>
          <p>আজ ঢাকায় সিপিডির গবেষণা পরিচালক ড. খন্দকার গোলাম মোয়াজ্জেম বলেন, ২০৩০ সালের মধ্যে ৩০ শতাংশ নবায়নযোগ্য বিদ্যুৎ উৎপাদনের লক্ষ্য অর্জন করতে হলে প্রতিবছর অন্তত ২,০০০ মেগাওয়াট সৌরবিদ্যুৎ গ্রিডে যুক্ত করতে হবে। বর্তমানে গ্রিড অবকাঠামো এর জন্য প্রস্তুত নয়।</p>
          <figure>
            <img src="/contents/uploads/2026/11/cab-press-conference.jpg" alt="ক্যাবের সংবাদ সম্মেলন" width="800" height="500" />
            <figcaption>ভোক্তা অধিকার সংরক্ষণে গণশুনানির দাবি ক্যাবের</figcaption>
            <span class="img-credit">ছবি: ইত্তেফাক</span>
          </figure>
          <p>অন্যদিকে ক্যাব দাবি করেছে, বিইআরসির গণশুনানি ছাড়া জ্বালানি মূল্য সমন্বয় করা হলে ভোক্তা স্বার্থ ক্ষুণ্ন হবে এবং শিল্প খাতে উৎপাদন ব্যয় ৮ শতাংশ পর্যন্ত বেড়ে যেতে পারে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://ittefaq.com.bd/704520/solar-grid-upgrade-pgcb': {
    status: 200,
    etag: '"itt-pgcb-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 08:05:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>গ্রিড আধুনিকায়নে পিজিসিবির ৩,২০০ কোটি টাকার প্রকল্প - ইত্তেফাক</title>
      <meta property="og:image" content="https://www.ittefaq.com.bd/contents/uploads/2026/11/broken-unreachable-substation.jpg" />
      <meta property="article:published_time" content="2026-11-29T14:05:00+06:00" />
    </head><body>
      <article>
        <h1 class="title">নবায়নযোগ্য বিদ্যুৎ নিতে পিজিসিবির ৩,২০০ কোটি টাকার স্মার্ট গ্রিড প্রকল্প অনুমোদন</h1>
        <div class="author">বিশেষ প্রতিনিধি</div>
        <div class="content_detail">
          <p>জ্বালানি নীতির বাস্তবায়নে সঞ্চালন লাইন শক্তিশালী করতে পাওয়ার গ্রিড কোম্পানি অব বাংলাদেশ (পিজিসিবি) ৩,২০০ কোটি টাকার স্মার্ট গ্রিড প্রকল্প হাতে নিয়েছে।</p>
          <p>এশীয় উন্নয়ন ব্যাংকের (এডিবি) অর্থায়নে এই প্রকল্পের আওতায় বগুড়া, ময়মনসিংহ ও চট্টগ্রামে তিনটি উচ্চক্ষমতার সাব-স্টেশন নির্মাণ করা হবে, যা ২,৫০০ মেগাওয়াট সৌরবিদ্যুৎ সঞ্চালন করতে পারবে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://kalerkantho.com/online/economy/2026/11/29/1450201': {
    status: 200,
    etag: '"kk-tax-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 05:30:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>নবায়নযোগ্য জ্বালানি বিনিয়োগে কর ছাড় ঘোষণা - কালের কণ্ঠ</title>
      <meta property="og:image" content="https://www.kalerkantho.com/assets/news_images/solar-tax-holiday.jpg" />
      <meta property="article:published_time" content="2026-11-29T11:30:00+06:00" />
    </head><body>
      <article>
        <h1 class="news-heading">নতুন বিদ্যুৎ ও জ্বালানি নীতিতে সৌর প্রকল্পে ১০ বছরের কর অবকাশ</h1>
        <div class="author-info">কালের কণ্ঠ প্রতিবেদক</div>
        <div class="news-article-body">
          <p>নতুন জাতীয় জ্বালানি নীতি-২০২৬ এর আওতায় ২০২৭ সালের মধ্যে স্থাপিত বেসরকারি সৌরবিদ্যুৎ কেন্দ্রগুলোকে ১০ বছরের জন্য শতভাগ কর অবকাশ দেওয়ার সিদ্ধান্ত নিয়েছে জাতীয় রাজস্ব বোর্ড (এনবিআর) ও জ্বালানি মন্ত্রণালয়।</p>
          <p>বিনিয়োগকারীরা জানিয়েছেন, ডলার সংকট ও এলসি জটিলতা নিরসন করা গেলে আগামী ১৮ মাসে ১,৫০০ মেগাওয়াট নবায়নযোগ্য বিদ্যুৎ উৎপাদন সম্ভব হবে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://bd-pratidin.com/economy/2026/11/29/998811': {
    status: 200,
    etag: '"bp-bss-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 07:10:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>বাসস: জ্বালানি তেলের মজুদ ও নতুন নীতি - বাংলাদেশ প্রতিদিন</title>
      <meta property="og:image" content="https://www.bd-pratidin.com/assets/green-fund-2026.jpg" />
      <meta property="article:published_time" content="2026-11-29T13:10:00+06:00" />
    </head><body>
      <article>
        <h1 class="headline">জ্বালানি মন্ত্রণালয়ের ঘোষণা: সবুজ তহবিলে ৪,৫০০ কোটি টাকা বরাদ্দ</h1>
        <div class="reporter">বাসস, ঢাকা</div>
        <div class="news-details">
          <p>বাসস জানায়, বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয় আগামী ২০৩০ সালের মধ্যে মোট বিদ্যুৎ উৎপাদনের ৩০ শতাংশ নবায়নযোগ্য উৎস থেকে আনার লক্ষ্য নিয়ে নতুন জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা করেছে। গতকাল ঢাকায় এক সংবাদ সম্মেলনে জ্বালানি উপদেষ্টা ড. মুহাম্মদ ফাওজুল কবির খান এই নীতির বিস্তারিত তুলে ধরেন।</p>
          <p>মন্ত্রণালয়ের তথ্য অনুযায়ী, ২০২৬-২৭ অর্থবছরে এই খাতে ৪,৫০০ কোটি টাকার সবুজ তহবিল গঠন করা হবে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://dailynayadiganta.com/economics/889120/lng-contract-review-energy-policy': {
    status: 200,
    etag: '"nd-lng-2026-v1"',
    lastModified: 'Sun, 29 Nov 2026 04:50:00 GMT',
    html: `<!doctype html><html lang="bn"><head>
      <title>এলএনজি চুক্তি পর্যালোচনা ও জ্বালানি নীতি - নয়া দিগন্ত</title>
      <meta property="og:image" content="https://www.dailynayadiganta.com/resources/img/lng-terminal.jpg" />
      <meta property="article:published_time" content="2026-11-29T10:50:00+06:00" />
    </head><body>
      <article>
        <h1 class="news-title">দীর্ঘমেয়াদি এলএনজি আমদানি চুক্তি পর্যালোচনার নির্দেশ জ্বালানি মন্ত্রণালয়ের</h1>
        <div class="byline">নয়া দিগন্ত প্রতিবেদক</div>
        <div class="news-content">
          <p>নতুন জ্বালানি নীতির আওতায় পেট্রোবাংলাকে উচ্চমূল্যের দীর্ঘমেয়াদি এলএনজি আমদানি চুক্তিগুলো পুনরায় পর্যালোচনা করার নির্দেশ দেওয়া হয়েছে।</p>
          <p>কর্মকর্তারা জানিয়েছেন, দেশীয় গ্যাস অনুসন্ধানে বাপেক্সের সক্ষমতা বাড়াতে ৫টি নতুন কূপ খনন প্রকল্প দ্রুত শুরু হবে।</p>
        </div>
      </article>
    </body></html>`,
  },
  'https://prothomalo.com/bangladesh/energy/bd-energy-policy-paywall-premium': {
    status: 200,
    etag: '"pa-paywall-v1"',
    lastModified: 'Sun, 29 Nov 2026 04:00:00 GMT',
    html: `<!doctype html><html><body>
      <article>
        <h1>প্রিমিয়াম বিশ্লেষণ: জ্বালানি খাতের গোপন চুক্তি</h1>
        <p>সাবস্ক্রাইব করুন পড়তে এবং সম্পূর্ণ প্রতিবেদন দেখতে লগইন করুন। Subscribe to continue reading this members-only content.</p>
      </article>
    </body></html>`,
  },
};

const HOMEPAGE_PAGES: Record<string, { html: string; etag: string; lastModified: string }> = {
  'https://prothomalo.com': {
    etag: '"pa-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav>
        <a href="/">হোম</a>
        <a href="/bangladesh">বাংলাদেশ</a>
        <a href="/politics">রাজনীতি</a>
        <a href="/tag/energy-crisis">ট্যাগ: জ্বালানি</a>
        <a href="https://ads.doubleclick.net/promo">বিজ্ঞাপন</a>
      </nav>
      <main>
        <a href="/bangladesh/energy/bd-new-energy-policy-2026?utm_source=homepage">বাংলাদেশে নতুন জ্বালানি নীতি ঘোষণা: নবায়নযোগ্য শক্তিতে ৩০ শতাংশ লক্ষ্য</a>
        <a href="/economy/dhaka-metro-rail-new-schedule-2026">মেট্রোরেলের নতুন সময়সূচি ও ভাড়া সমন্বয় প্রস্তাব জমা দিল ডিএমটিসিএল</a>
        <a href="/bangladesh/energy/bd-energy-policy-paywall-premium">প্রিমিয়াম বিশ্লেষণ: জ্বালানি খাতের গোপন চুক্তি</a>
      </main>
    </body></html>`,
  },
  'https://jugantor.com': {
    etag: '"jug-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav><a href="/national">জাতীয়</a><a href="/economics">অর্থনীতি</a></nav>
      <main>
        <a href="/economics/891024/energy-ministry-tariffs-berc">নতুন জ্বালানি নীতি বাস্তবায়নে বিইআরসির মূল্য সমন্বয় ফর্মুলা চূড়ান্ত</a>
        <a href="/national/891030/bangladesh-bank-policy-rate">মূল্যস্ফীতি নিয়ন্ত্রণে নীতি সুদের হার অপরিবর্তিত রাখল বাংলাদেশ ব্যাংক</a>
      </main>
    </body></html>`,
  },
  'https://ittefaq.com.bd': {
    etag: '"itt-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav><a href="/national">জাতীয়</a><a href="/economy">অর্থনীতি</a></nav>
      <main>
        <a href="/704512/energy-policy-reaction-cab-cpd">জ্বালানি নীতির বাস্তবায়ন ও ভর্তুকি নিয়ে প্রশ্ন তুলল সিপিডি ও ক্যাব</a>
        <a href="/704520/solar-grid-upgrade-pgcb">নবায়নযোগ্য বিদ্যুৎ নিতে পিজিসিবির ৩,২০০ কোটি টাকার স্মার্ট গ্রিড প্রকল্প অনুমোদন</a>
      </main>
    </body></html>`,
  },
  'https://kalerkantho.com': {
    etag: '"kk-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav><a href="/online">অনলাইন</a><a href="/business">ব্যবসা</a></nav>
      <main>
        <a href="/online/economy/2026/11/29/1450201">নতুন বিদ্যুৎ ও জ্বালানি নীতিতে সৌর প্রকল্পে ১০ বছরের কর অবকাশ</a>
      </main>
    </body></html>`,
  },
  'https://bd-pratidin.com': {
    etag: '"bp-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav><a href="/national">জাতীয়</a><a href="/economy">অর্থনীতি</a></nav>
      <main>
        <a href="/economy/2026/11/29/998811">জ্বালানি মন্ত্রণালয়ের ঘোষণা: সবুজ তহবিলে ৪,৫০০ কোটি টাকা বরাদ্দ</a>
      </main>
    </body></html>`,
  },
  'https://dailynayadiganta.com': {
    etag: '"nd-home-20261129"',
    lastModified: 'Sun, 29 Nov 2026 08:00:00 GMT',
    html: `<!doctype html><html><body>
      <nav><a href="/politics">রাজনীতি</a><a href="/economics">অর্থনীতি</a></nav>
      <main>
        <a href="/economics/889120/lng-contract-review-energy-policy">দীর্ঘমেয়াদি এলএনজি আমদানি চুক্তি পর্যালোচনার নির্দেশ জ্বালানি মন্ত্রণালয়ের</a>
      </main>
    </body></html>`,
  },
};

const RSS_AND_SITEMAPS: Record<string, string> = {
  'https://kalerkantho.com/rss.xml': `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>
    <title>Kaler Kantho</title>
    <item>
      <title>নতুন বিদ্যুৎ ও জ্বালানি নীতিতে সৌর প্রকল্পে ১০ বছরের কর অবকাশ</title>
      <link>https://www.kalerkantho.com/online/economy/2026/11/29/1450201</link>
      <description>জাতীয় জ্বালানি নীতি-২০২৬ ও নবায়নযোগ্য সৌর বিদ্যুৎ প্রকল্পে কর ছাড় ঘোষণা করেছে এনবিআর ও জ্বালানি মন্ত্রণালয়।</description>
      <pubDate>2026-11-29T11:30:00+06:00</pubDate>
    </item>
  </channel></rss>`,
  'https://bd-pratidin.com/sitemap.xml': `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
    <url>
      <loc>https://www.bd-pratidin.com/economy/2026/11/29/998811</loc>
      <news:title>জ্বালানি মন্ত্রণালয়ের ঘোষণা ও নতুন জ্বালানি নীতি সবুজ তহবিল ৪৫০০ কোটি টাকা</news:title>
      <news:publication_date>2026-11-29T13:10:00+06:00</news:publication_date>
    </url>
  </urlset>`,
};

function getSeedForDomain(hostname: string) {
  const clean = hostname.toLowerCase().replace(/^www\./, '');
  return (
    BANGLADESH_NEWSPAPER_SEEDS.find(
      (s) =>
        s.source.domain === clean ||
        (s.source.domainAliases ?? []).includes(clean),
    ) ?? null
  );
}

function buildSynthesizedArticle(domain: string, slug: string): { title: string; html: string; url: string } {
  const seed = getSeedForDomain(domain);
  const name = seed?.source.name ?? domain;
  const nameBn = seed?.source.nameBn ?? domain;
  const isEn = seed?.source.language === 'en';
  const url = `https://${domain}/news/20261129/${slug}`;

  if (isEn) {
    const title = `${name}: Bangladesh Energy Policy 2026 targets 30% renewable power and BERC tariff reform`;
    return {
      url,
      title,
      html: `<!doctype html><html lang="en"><head>
        <title>${title}</title>
        <meta property="og:image" content="https://${domain}/media/2026/11/${slug}-hero.jpg" />
        <meta property="article:section" content="Economy" />
        <meta property="article:published_time" content="2026-11-29T11:15:00+06:00" />
      </head><body>
        <article>
          <h1 class="headline">${title}</h1>
          <div class="author">${name} Business Desk</div>
          <div class="article-content">
            <p>${name} reports that the Ministry of Power, Energy and Mineral Resources announced the National Energy Policy 2026 aiming for 30 percent renewable power generation by 2030, backed by a Tk 4,500 crore green transition fund.</p>
            <p>BERC will implement a quarterly fuel pricing adjustment formula while PGCB expands grid capacity for solar generation.</p>
          </div>
        </article>
      </body></html>`,
    };
  }

  const title = `${nameBn}: নতুন জ্বালানি নীতি-২০২৬ ও নবায়নযোগ্য বিদ্যুৎ খাতে ৪,৫০০ কোটি টাকার তহবিল`;
  return {
    url,
    title,
    html: `<!doctype html><html lang="bn"><head>
      <title>${title}</title>
      <meta property="og:image" content="https://${domain}/media/2026/11/${slug}-hero.jpg" />
      <meta property="article:section" content="অর্থনীতি" />
      <meta property="article:published_time" content="2026-11-29T11:15:00+06:00" />
    </head><body>
      <article>
        <h1 class="headline">${title}</h1>
        <div class="author">${nameBn} প্রতিবেদক</div>
        <div class="article-content">
          <p>${nameBn}-এর প্রতিবেদনে জানানো হয়েছে, বিদ্যুৎ, জ্বালানি ও খনিজ সম্পদ মন্ত্রণালয় ২০৩০ সালের মধ্যে ৩০ শতাংশ নবায়নযোগ্য বিদ্যুৎ উৎপাদনের লক্ষ্য নিয়ে জাতীয় জ্বালানি নীতি-২০২৬ ঘোষণা করেছে।</p>
          <p>বিইআরসি প্রতি তিন মাস পরপর জ্বালানি মূল্য সমন্বয় করবে এবং সৌরবিদ্যুৎ প্রকল্পে বিশেষ কর অবকাশ ও ৪,৫০০ কোটি টাকার সবুজ তহবিল গঠন করা হবে।</p>
        </div>
      </article>
    </body></html>`,
  };
}

function buildDynamicSearchHtml(hostname: string, query: string): string {
  const cleanHost = hostname.replace(/^www\./, '');
  const qLower = query.toLowerCase();
  const candidates: Array<{ url: string; title: string; snippet: string }> = [];

  for (const [url, page] of Object.entries(ARTICLE_PAGES)) {
    if (!url.includes(cleanHost)) continue;
    if (url.includes('paywall')) continue;
    const titleMatch = /<h1[^>]*>([^<]+)<\/h1>/i.exec(page.html);
    const title = titleMatch?.[1] ?? url;
    candidates.push({ url, title, snippet: `${title} সম্পর্কিত বিস্তারিত প্রতিবেদন` });
  }

  if (candidates.length === 0) {
    const synth = buildSynthesizedArticle(cleanHost, 'energy-policy-report');
    candidates.push({
      url: synth.url,
      title: synth.title,
      snippet: `${synth.title} — ${qLower}`,
    });
  }

  const cards = candidates
    .map(
      (c) => `
      <article class="search-result-item story-card news-card news-item search-item">
        <a href="${c.url}">
          <h2 class="headline title">${c.title}</h2>
        </a>
        <p class="excerpt summary lead">${c.snippet}</p>
        <time datetime="2026-11-29T10:00:00+06:00">2026-11-29</time>
      </article>`,
    )
    .join('\n');

  return `<!doctype html><html><body><section class="search-results">${cards}</section></body></html>`;
}

export function resolveFixtureResource(rawUrl: string): FixtureResource {
  const cleanUrl = rawUrl.replace('://www.', '://').replace('://prothom-alo.com', '://prothomalo.com');

  try {
    const parsed = new URL(cleanUrl);
    if (parsed.pathname.includes('/search')) {
      const q = parsed.searchParams.get('q') ?? '';
      return {
        url: cleanUrl,
        status: 200,
        body: buildDynamicSearchHtml(parsed.hostname, q),
      };
    }
  } catch {
    // fall through
  }

  const noQuery = cleanUrl.split('?')[0];
  const noSlash = noQuery.replace(/\/$/, '');
  const hp = HOMEPAGE_PAGES[noQuery] ?? HOMEPAGE_PAGES[noSlash];
  if (hp) {
    return { url: noSlash, status: 200, body: hp.html, etag: hp.etag, lastModified: hp.lastModified };
  }
  if (RSS_AND_SITEMAPS[noQuery]) {
    return { url: noQuery, status: 200, body: RSS_AND_SITEMAPS[noQuery] };
  }
  const art = ARTICLE_PAGES[noQuery] ?? ARTICLE_PAGES[noSlash];
  if (art) {
    return {
      url: noSlash,
      status: art.status,
      body: art.html,
      etag: art.etag,
      lastModified: art.lastModified,
    };
  }

  // Dynamic representative fixtures for the remaining 44 Bangladeshi outlets
  try {
    const parsed = new URL(noQuery);
    const seed = getSeedForDomain(parsed.hostname);
    if (seed) {
      if (parsed.pathname === '' || parsed.pathname === '/') {
        const synth = buildSynthesizedArticle(seed.source.domain, 'energy-policy-report');
        return {
          url: noQuery,
          status: 200,
          etag: `"${seed.config.adapterKey}-home-v1"`,
          body: `<!doctype html><html><body>
            <nav><a href="/">Home</a><a href="/economy">Economy</a></nav>
            <main><a href="${synth.url}">${synth.title}</a></main>
          </body></html>`,
        };
      }
      if (parsed.pathname.endsWith('.xml') || parsed.pathname.endsWith('/feed')) {
        const synth = buildSynthesizedArticle(seed.source.domain, 'energy-policy-report');
        if (parsed.pathname.includes('sitemap')) {
          return {
            url: noQuery,
            status: 200,
            body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
              <url><loc>${synth.url}</loc><news:title>${synth.title}</news:title><news:publication_date>2026-11-29T11:15:00+06:00</news:publication_date></url>
            </urlset>`,
          };
        }
        return {
          url: noQuery,
          status: 200,
          body: `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${seed.source.name}</title>
            <item><title>${synth.title}</title><link>${synth.url}</link><description>${synth.title}</description><pubDate>2026-11-29T11:15:00+06:00</pubDate></item>
          </channel></rss>`,
        };
      }
      if (parsed.pathname.includes('energy-policy-report')) {
        const synth = buildSynthesizedArticle(seed.source.domain, 'energy-policy-report');
        return { url: noQuery, status: 200, body: synth.html, etag: `"${seed.config.adapterKey}-art-v1"` };
      }
    }
  } catch {
    // ignore
  }

  return { url: cleanUrl, status: 404, body: '' };
}

export function resolveFixtureImageProbe(imageUrl: string): ImageProbeResult {
  if (/broken-unreachable|404/i.test(imageUrl)) {
    return {
      status: 'unreachable',
      httpStatus: 404,
      contentType: null,
      error: 'Fixture image probe returned HTTP 404 Not Found',
    };
  }
  return {
    status: 'valid',
    httpStatus: 200,
    contentType: 'image/jpeg',
    error: null,
  };
}
