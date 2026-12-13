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
const GROUP_LINK = 'https://t.me/sex_group14'; // ফাঁকা রাখলে গ্রুপের অংশ দেখাবে না
const ALWAYS_USE_POST_LINK = false; // true দিলে "ফুল ভিডিও" লিংকে সবসময় পোস্টের লিংক বসবে
// ================================================

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Telegram ----------
async function parseRes(r) {
  let j = {};
  try { j = await r.json(); } catch (e) {}
  return { status: r.status, desc: j.description || '', result: j.result };
}

async function tg(method, payload) {
  const r = await fetch(API + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return parseRes(r);
}

function isBlocked(res) {
  return res.status === 403 || /chat not found|deactivated|blocked/i.test(res.desc);
}

async function sendText(chat, text) {
  return tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML' });
}

// ---------- লেখা ও ছবি বের করা ----------
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
  if (m) {
    const u = m[1].replace(/&amp;/g, '&');
    return u.startsWith('//') ? 'https:' + u : u;
  }
  const t = e.media$thumbnail && e.media$thumbnail.url;
  if (t) return t.replace(/\/s\d+(-c)?\//, '/s1600/');
  return null;
}

// পোস্টের ভেতর থেকে প্রথম বাইরের লিংক বের করে (ছবির লিংক বাদ দিয়ে)
function findVideoLink(html) {
  const clean = String(html || '').replace(/<img[^>]*>/gi, ' ');
  const urls = clean.match(/https?:\/\/[^\s"'<>)]+/g) || [];
  return urls.find(u =>
    !/blogspot\.|blogger\.com|googleusercontent|google\.com|t\.me|telegram\.me|ibb\.co|imgbb|\.(jpe?g|png|gif|webp)(\?|$)/i.test(u)
  ) || null;
}

// ---------- একটাই পোস্ট, বাটন ভেতরে ----------
// বাটন চওড়া করার জন্য দুই পাশে অদৃশ্য ফাঁকা অক্ষর (U+2800)
// সংখ্যা বাড়ালে বাটন বড় হবে, কমালে ছোট হবে
function wide(text, n) {
  const pad = '\u2800'.repeat(n);
  return pad + text + pad;
}

function btn(text, url, style) {
  return '<tg-button type="url" style="' + (style || 'primary') + '" url="' + esc(url) + '">' +
    text + '</tg-button>';
}

function row(...buttons) {
  return '<tg-button-row align="center">' + buttons.join('') + '</tg-button-row>';
}

function buildPost(e) {
  const link = e.link.find(l => l.rel === 'alternate').href;
  const html = (e.content && e.content.$t) || '';
  let title = strip(e.title && e.title.$t);
  if (!title) title = strip(html).slice(0, 60) || 'নতুন পোস্ট';
  const videoLink = ALWAYS_USE_POST_LINK ? null : findVideoLink(html);
  const target = videoLink || link;

  const LINE = '<p>━━━━━━━━━━━━━━━━━━━━</p>';

  let body =
    '<h3>🔥 FULL VIDEO UPDATE 🔥</h3>' +
    LINE +
    '<p>🎬 Full Video দেখুন নিচের লিংকে 👇</p>' +
    row(btn(wide('🎦 ফুল ভিডিও লিংক', 6), target, 'success')) +
    '<p>🔥 ভিডিও দেখার নিয়ম ⤵️</p>' +
    row(btn(wide('🛂 ভিডিও দেখার নিয়ম', 5), HOWTO_LINK)) +
    '<p>🤖 Support ID: ' + esc(SUPPORT_ID) + '</p>' +
    row(btn(wide('💬 সাপোর্ট', 9), SUPPORT_LINK)) +
    LINE +
    '<p>~~~~~I LOVE YOU ALL~~~~~</p>' +
    LINE +
    '<p>🔥 সবাই একটি করে রিয়েক্ট দিয়ে যাবেন।</p>';

  if (GROUP_LINK) {
    body +=
      '<p>💬 আড্ডা গ্রুপে যুক্ত হোন ⤵️</p>' +
      row(btn(wide('🔗 আড্ডা গ্রুপ', 8), GROUP_LINK));
  }

  body +=
    LINE +
    '<p>📢 আমাদের সকল চ্যানেলের আপডেট পেতে যুক্ত থাকুন!</p>' +
    '<p>তাই নতুন নতুন ভিডিওর আপডেট পেতে অবশ্যই আমাদের এই চ্যানেলে জয়েন হয়ে থাকুন।</p>' +
    '<p>🔗 Channel Link:</p>' +
    row(btn(wide('♻️ বেকাপ চ্যানেল', 6), CHANNEL_LINK)) +
    LINE +
    '<p>❤️ ধন্যবাদ সবাইকে আমাদের সাথে থাকার জন্য!</p>';

  return { link, title, target, image: firstImage(e), body };
}

// ---------- পোস্ট পাঠানো ----------
const PHOTO_TAG = '<img src="tg://photo?id=p1"/>';

function saveFileId(post, r) {
  const blocks = (r.result && r.result.rich_message && r.result.rich_message.blocks) || [];
  const b = blocks.find(x => x.type === 'photo');
  if (b && b.photo && b.photo.length) post.fileId = b.photo[b.photo.length - 1].file_id;
}

// ছবি: file_id বা লিংক দিয়ে
function richWithPhoto(chat, post, source) {
  return tg('sendRichMessage', {
    chat_id: chat,
    rich_message: {
      html: PHOTO_TAG + post.body,
      media: [{ id: 'p1', media: { type: 'photo', media: source } }]
    }
  });
}

// ছবি: নিজে ডাউনলোড করে আপলোড
async function richUpload(chat, post) {
  try {
    if (!post.buf) {
      const resp = await fetch(post.image, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!resp.ok) throw new Error('image HTTP ' + resp.status);
      post.buf = Buffer.from(await resp.arrayBuffer());
      post.mime = (resp.headers.get('content-type') || 'image/jpeg').split(';')[0];
    }
    const form = new FormData();
    form.append('chat_id', String(chat));
    form.append('rich_message', JSON.stringify({
      html: PHOTO_TAG + post.body,
      media: [{ id: 'p1', media: { type: 'photo', media: 'attach://pic' } }]
    }));
    form.append('pic', new Blob([post.buf], { type: post.mime }), 'photo.jpg');
    return parseRes(await fetch(API + '/sendRichMessage', { method: 'POST', body: form }));
  } catch (e) {
    console.log('image download failed:', e.message);
    return { status: 0, desc: String(e.message) };
  }
}

async function sendPost(chat, post) {
  let r;

  if (post.image) {
    r = await richWithPhoto(chat, post, post.fileId || post.image);
    if (r.status !== 200 && !isBlocked(r)) {
      console.log('rich photo failed:', r.desc);
      r = await richUpload(chat, post);
    }
    if (r.status === 200) { saveFileId(post, r); return 'ok'; }
    if (isBlocked(r)) return 'blocked';
    console.log('rich upload failed:', r.desc);
  }

  // ছবি না থাকলে বা ছবি ব্যর্থ হলে
  r = await tg('sendRichMessage', { chat_id: chat, rich_message: { html: post.body } });
  if (r.status === 200) return 'ok';
  if (isBlocked(r)) return 'blocked';
  console.log('sendRichMessage failed:', r.desc);

  // শেষ উপায়: সাধারণ মেসেজ
  r = await tg('sendMessage', {
    chat_id: chat,
    text: '📌 ' + post.title + '\n' + post.target,
    reply_markup: { inline_keyboard: [[{ text: '▶️ ফুল ভিডিও', url: post.target }]] }
  });
  if (isBlocked(r)) return 'blocked';
  return r.status === 200 ? 'ok' : 'error';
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
      const challenge = url.searchParams.get('hub.challenge');
      console.log('WebSub verify:', url.searchParams.get('hub.mode'));
      res.statusCode = challenge ? 200 : 404;
      res.end(challenge || '');
    } else {
      req.resume();
      req.on('end', () => {
        res.end('ok');
        console.log('WebSub ping received');
        setTimeout(checkPosts, 3000);
        setTimeout(checkPosts, 25000);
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
