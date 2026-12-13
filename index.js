const http = require('http');
const admin = require('firebase-admin');

// FIREBASE_KEY (পুরো JSON) অথবা তিনটি আলাদা ভ্যারিয়েবল, দুটোই চলবে
const cred = process.env.FIREBASE_KEY
  ? JSON.parse(process.env.FIREBASE_KEY)
  : {
      projectId: process.env.FB_PROJECT_ID,
      clientEmail: process.env.FB_CLIENT_EMAIL,
      privateKey: (process.env.FB_PRIVATE_KEY || '').replace(/\\n/g, '\n')
    };
admin.initializeApp({ credential: admin.credential.cert(cred) });
const db = admin.firestore();

const TOKEN = process.env.TOKEN;
const SECRET = process.env.SECRET;
const BLOG = 'https://imocall9.blogspot.com';
const FEED = BLOG + '/feeds/posts/default?alt=json&max-results=5';
const TOPIC = BLOG + '/feeds/posts/default';
const HUB = 'https://pubsubhubbub.appspot.com/subscribe';
const API = 'https://api.telegram.org/bot' + TOKEN;

// ===== আপনার লিংকগুলো এখানে বদলাতে পারবেন =====
const HOWTO_LINK = 'https://t.me/mmjhbvj/7';
const SUPPORT_ID = '@Xxx9877_bot';
const SUPPORT_LINK = 'https://t.me/Xxx9877_bot';
const CHANNEL_LINK = 'https://t.me/+B5O0rSHQEjVhZWY1';
const GROUP_LINK = 'https://t.me/sex_group14'; // আড্ডা গ্রুপের লিংক নিজে এখানে বসান, ফাঁকা থাকলে দেখাবে না
// ================================================

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Telegram ----------
async function tg(method, payload) {
  const r = await fetch(API + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  let j = {};
  try { j = await r.json(); } catch (e) {}
  return { status: r.status, desc: j.description || '' };
}

function isBlocked(res) {
  return res.status === 403 || /chat not found|deactivated|blocked/i.test(res.desc);
}

async function sendText(chat, text) {
  return tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML' });
}

// ---------- লেখা ও ছবি বের করা ----------
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function strip(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstImage(e) {
  const html = (e.content && e.content.$t) || '';
  const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (m) return m[1].startsWith('//') ? 'https:' + m[1] : m[1];
  const t = e.media$thumbnail && e.media$thumbnail.url;
  if (t) return t.replace(/\/s\d+(-c)?\//, '/s1600/');
  return null;
}

// পোস্টের ভেতর থেকে প্রথম বাইরের লিংক (ভিডিও লিংক) বের করে
function findVideoLink(html) {
  const urls = String(html || '').match(/https?:\/\/[^\s"'<>)]+/g) || [];
  return urls.find(u => !/blogspot\.|blogger\.com|googleusercontent|google\.com|t\.me|telegram\.me/i.test(u)) || null;
}

// ---------- Premium Post Message ----------
function buildPost(e) {
  const link = e.link.find(l => l.rel === 'alternate').href;
  const html = (e.content && e.content.$t) || '';
  const summary = strip(html);
  let title = strip(e.title && e.title.$t);
  if (!title) title = summary.slice(0, 60) || 'নতুন পোস্ট';
  const videoLink = findVideoLink(html);

  const LINE = '━━━━━━━━━━━━━━━━━━━━';
  let caption =
    '🔥 <b>FULL VIDEO UPDATE</b> 🔥\n' + LINE + '\n\n' +
    '📌 <b>' + esc(title) + '</b>\n\n' +
    '🎬 <b>Full Video দেখুন নিচের লিংকে</b> 👇\n' +
    '🔗 ' + esc(videoLink || link) + '\n\n' +
    '🔥 <b>ভিডিও দেখার নিয়ম</b> ⤵️\n' +
    '📌 ' + esc(HOWTO_LINK) + '\n\n' +
    '🤖 Support ID: ' + esc(SUPPORT_ID) + '\n\n' +
    LINE + '\n\n' +
    '~~~~~<b>I LOVE YOU ALL</b>~~~~~\n\n' +
    LINE + '\n\n' +
    '🔥 সবাই একটি করে রিয়েক্ট দিয়ে যাবেন।\n\n';
  if (GROUP_LINK) {
    caption += '💬 <b>আড্ডা গ্রুপে যুক্ত হোন</b> ⤵️\n🔗 ' + esc(GROUP_LINK) + '\n\n' + LINE + '\n\n';
  }
  caption +=
    '📢 <b>আমাদের সকল চ্যানেলের আপডেট পেতে যুক্ত থাকুন!</b>\n\n' +
    'তাই নতুন নতুন ভিডিওর আপডেট পেতে অবশ্যই আমাদের এই চ্যানেলে জয়েন হয়ে থাকুন।\n\n' +
    '🔗 Channel Link: ' + esc(CHANNEL_LINK) + '\n\n' +
    LINE + '\n' +
    '❤️ <b>ধন্যবাদ সবাইকে আমাদের সাথে থাকার জন্য!</b>';

  return { link, title, caption, image: firstImage(e), videoLink };
}

// ---------- Send Post With Buttons ----------
async function sendPost(chat, post) {
  const share = 'https://t.me/share/url?url=' + encodeURIComponent(post.link) +
    '&text=' + encodeURIComponent(post.title);
  const rows = [
    [{ text: '▶️ ফুল ভিডিও দেখুন', url: post.videoLink || post.link }],
    [
      { text: '🎓 ভিডিও দেখার নিয়ম', url: HOWTO_LINK },
      { text: '💬 সাপোর্ট', url: SUPPORT_LINK }
    ]
  ];
  const third = [{ text: '📢 চ্যানেল জয়েন', url: CHANNEL_LINK }];
  if (GROUP_LINK) third.push({ text: '💬 আড্ডা গ্রুপ', url: GROUP_LINK });
  rows.push(third);
  rows.push([{ text: '📤 শেয়ার', url: share }, { text: '🌐 ব্লগ', url: BLOG }]);
  const markup = { inline_keyboard: rows };

  // ছবির ক্যাপশনে ১০২৪ অক্ষরের সীমা আছে, বেশি হলে ছবি আলাদা, লেখা আলাদা পাঠায়
  if (post.image && post.caption.length <= 1000) {
    const r = await tg('sendPhoto', {
      chat_id: chat, photo: post.image, caption: post.caption,
      parse_mode: 'HTML', reply_markup: markup
    });
    if (r.status === 200) return 'ok';
    if (isBlocked(r)) return 'blocked';
  } else if (post.image) {
    const r = await tg('sendPhoto', { chat_id: chat, photo: post.image });
    if (isBlocked(r)) return 'blocked';
  }
  const r2 = await tg('sendMessage', {
    chat_id: chat, text: post.caption, parse_mode: 'HTML',
    reply_markup: markup, link_preview_options: { is_disabled: true }
  });
  if (r2.status === 200) return 'ok';
  return isBlocked(r2) ? 'blocked' : 'error';
}

// ---------- ইউজারের কমান্ড ----------
async function handleUpdate(update) {
  const m = update.message;
  if (!m || !m.text) return;
  const id = String(m.chat.id);

  if (m.text === '/stop') {
    await db.collection('users').doc(id).delete();
    await sendText(id, '🔕 নোটিফিকেশন বন্ধ করা হয়েছে।\nআবার চালু করতে /start দিন।');

  } else if (m.text === '/start') {
    await db.collection('users').doc(id).set({ joined: Date.now() });

    const LINE = '━━━━━━━━━━━━━━━━━━━━';
    const welcome =
      '🎉 <b>স্বাগতম!</b> 🎉\n' + LINE + '\n\n' +
      '✅ আপনি সফলভাবে যুক্ত হয়েছেন।\n\n' +
      '📸 নতুন পোস্ট হলেই <b>ছবিসহ</b> সাথে সাথে এখানে জানিয়ে দেব।\n\n' +
      '🔥 <b>কোনো আপডেট মিস করবেন না!</b>\n\n' +
      LINE + '\n' +
      '❤️ <i>আমাদের সাথে থাকার জন্য ধন্যবাদ</i>';

    await tg('sendMessage', {
      chat_id: id,
      text: welcome,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🌐 ব্লগ ভিজিট করুন', url: BLOG }],
          [
            { text: '🎓 দেখার নিয়ম', url: HOWTO_LINK },
            { text: '💬 সাপোর্ট', url: SUPPORT_LINK }
          ]
        ]
      }
    });
  }
}

// ---------- নতুন পোস্ট চেক ----------
let checking = false;
async function checkPosts() {
  if (checking) return;
  checking = true;
  try {
    const metaRef = db.doc('meta/last');
    const snap = await metaRef.get();
    const last = snap.exists ? snap.data().id : null;

    const data = await (await fetch(FEED + '&t=' + Date.now())).json();
    const entries = data.feed.entry || [];
    if (!entries.length) return;
    if (!last) { await metaRef.set({ id: entries[0].id.$t }); return; }

    const fresh = [];
    for (const e of entries) {
      if (e.id.$t === last) break;
      fresh.push(e);
    }
    if (!fresh.length) return;
    await metaRef.set({ id: entries[0].id.$t });

    const users = (await db.collection('users').get()).docs.map(d => d.id);
    const blocked = new Set();
    for (const e of fresh.reverse()) {
      const post = buildPost(e);
      for (const u of users) {
        if (blocked.has(u)) continue;
        const res = await sendPost(u, post);
        if (res === 'blocked') blocked.add(u);
        await sleep(50);
      }
    }
    for (const u of blocked) await db.collection('users').doc(u).delete();
  } catch (err) {
    console.error('checkPosts error:', err);
  } finally {
    checking = false;
  }
}

// ---------- WebSub (তাৎক্ষণিক সংকেত) ----------
let lastSub = 0;
async function subscribeHub() {
  if (!process.env.RENDER_EXTERNAL_URL) return;
  if (Date.now() - lastSub < 12 * 3600 * 1000) return; // ১২ ঘণ্টায় একবার নবায়ন
  lastSub = Date.now();
  try {
    const r = await fetch(HUB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        'hub.mode': 'subscribe',
        'hub.topic': TOPIC,
        'hub.callback': process.env.RENDER_EXTERNAL_URL + '/websub/' + SECRET,
        'hub.verify': 'async',
        'hub.lease_seconds': '432000'
      })
    });
    console.log('WebSub subscribe status:', r.status, (await r.text()).slice(0, 200));
  } catch (e) {
    console.error('WebSub subscribe error:', e);
  }
}

// ---------- সার্ভার ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && url.pathname === '/tg/' + SECRET) {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      res.end('ok');
      try { handleUpdate(JSON.parse(body)).catch(console.error); } catch (e) { console.error(e); }
    });

  } else if (url.pathname === '/websub/' + SECRET) {
    if (req.method === 'GET') {
      // হাব যাচাই করছে: challenge ফেরত দিতে হয়
      const challenge = url.searchParams.get('hub.challenge');
      console.log('WebSub verify:', url.searchParams.get('hub.mode'));
      res.statusCode = challenge ? 200 : 404;
      res.end(challenge || '');
    } else {
      // হাব জানাচ্ছে নতুন পোস্ট হয়েছে
      req.resume();
      req.on('end', () => {
        res.end('ok');
        console.log('WebSub ping received');
        setTimeout(checkPosts, 3000);   // Blogger ফিড হালনাগাদ হওয়ার জন্য একটু অপেক্ষা
        setTimeout(checkPosts, 25000);  // না ধরলে আবার
      });
    }

  } else if (url.pathname === '/check/' + SECRET) {
    res.end('ok');
    checkPosts();
    subscribeHub();

  } else {
    res.end('running');
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, async () => {
  console.log('Listening on', PORT);
  if (process.env.RENDER_EXTERNAL_URL) {
    const url = process.env.RENDER_EXTERNAL_URL + '/tg/' + SECRET;
    const r = await fetch(API + '/setWebhook?url=' + encodeURIComponent(url));
    console.log('setWebhook:', await r.text());
    subscribeHub();
  }
});
