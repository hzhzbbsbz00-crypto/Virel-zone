const http = require('http');
const admin = require('firebase-admin');

admin.initializeApp({
  credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_KEY))
});
const db = admin.firestore();

const TOKEN = process.env.TOKEN;
const SECRET = process.env.SECRET;
const FEED = 'https://imocall9.blogspot.com/feeds/posts/default?alt=json&max-results=5';
const API = 'https://api.telegram.org/bot' + TOKEN;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ব্লক করা ইউজার হলে false ফেরত দেয়
async function send(chat, text) {
  const r = await fetch(API + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text })
  });
  return !(r.status === 403 || r.status === 400);
}

async function handleUpdate(update) {
  const m = update.message;
  if (!m || !m.text) return;
  const id = String(m.chat.id);
  if (m.text === '/stop') {
    await db.collection('users').doc(id).delete();
    await send(id, 'আপনি আর নোটিফিকেশন পাবেন না। আবার চালু করতে /start দিন।');
  } else if (m.text === '/start') {
    await db.collection('users').doc(id).set({ joined: Date.now() });
    await send(id, 'স্বাগতম! নতুন পোস্ট হলে এখানে জানিয়ে দেব। বন্ধ করতে /stop দিন।');
  }
}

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
      const link = e.link.find(l => l.rel === 'alternate').href;
      const text = 'নতুন পোস্ট: ' + e.title.$t + '\n' + link;
      for (const u of users) {
        if (blocked.has(u)) continue;
        if (!(await send(u, text))) blocked.add(u);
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
