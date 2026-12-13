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
const API = 'https://api.telegram.org/bot' + TOKEN;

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

function buildPost(e) {
  const link = e.link.find(l => l.rel === 'alternate').href;
  const summary = strip(e.content && e.content.$t);
  let title = strip(e.title && e.title.$t);
  if (!title) title = summary.slice(0, 60) || 'নতুন পোস্ট';
  let snip = summary.slice(0, 250) + (summary.length > 250 ? '…' : '');
  if (snip === title) snip = '';

  let caption = '🔔 <b>নতুন পোস্ট</b>\n\n📌 <b>' + esc(title) + '</b>';
  if (snip) caption += '\n\n' + esc(snip);

  return { link, caption, image: firstImage(e) };
}

// ---------- পোস্ট পাঠানো ----------
async function sendPost(chat, post) {
  const markup = {
    inline_keyboard: [
      [{ text: '📖 পোস্টটি দেখুন', url: post.link }],
      [{ text: '🌐 ব্লগ ভিজিট করুন', url: BLOG }]
    ]
  };
  if (post.image) {
    const r = await tg('sendPhoto', {
      chat_id: chat, photo: post.image, caption: post.caption,
      parse_mode: 'HTML', reply_markup: markup
    });
    if (r.status === 200) return 'ok';
    if (isBlocked(r)) return 'blocked';
  }
  const r2 = await tg('sendMessage', {
    chat_id: chat, text: post.caption, parse_mode: 'HTML',
    reply_markup: markup, link_preview_options: { is_disabled: true }
  });
  if (r2.status === 200) return 'ok';
  return isBlocked(r2) ? 'blocked' : 'error';
}

// ---------- ইউজার কমান্ড ----------
async function handleUpdate(update) {
  const m = update.message;
  if (!m || !m.text) return;
  const id = String(m.chat.id);
  if (m.text === '/stop') {
    await db.collection('users').doc(id).delete();
    await sendText(id, '🔕 আপনি আর নোটিফিকেশন পাবেন না।\nআবার চালু করতে /start দিন।');
  } else if (m.text === '/start') {
    await db.collection('users').doc(id).set({ joined: Date.now() });
    await sendText(id, '✨ <b>স্বাগতম!</b>\n\nনতুন পোস্ট হলেই ছবিসহ এখানে জানিয়ে দেব।\n\n🔕 বন্ধ করতে /stop দিন।');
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

    const data = await (await fetch(FEED)).json();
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

// ---------- সার্ভার ----------
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/tg/' + SECRET) {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      res.end('ok');
      try { handleUpdate(JSON.parse(body)).catch(console.error); } catch (e) { console.error(e); }
    });
  } else if (req.url === '/check/' + SECRET) {
    res.end('ok');
    checkPosts();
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
  }
});
