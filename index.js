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
const HUB = 'https://pubsubhubbub.appspot.com/subscribe';
const API = 'https://api.telegram.org/bot' + TOKEN;

const ADMIN_ID = '8404401644';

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
  return {
    status: r.status, desc: j.description || '', result: j.result,
    retryAfter: j.parameters && j.parameters.retry_after
  };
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

// ---------- সেটিংস (Firestore) ----------
const settingsRef = () => db.doc('config/settings');

async function getSettings() {
  const snap = await settingsRef().get();
  const d = snap.exists ? snap.data() : {};
  return {
    blogs: d.blogs || [BLOG],
    targets: d.targets || {},   // গ্রুপ/চ্যানেল: { chatId: নাম }
    forward: d.forward === true, // শুরুতে বন্ধ থাকে
    emoji: d.emoji || {},       // বাটনের এনিমেশন ইমোজি
    buttons: d.buttons || {}    // প্যানেল থেকে বদলানো রং, সাইজ, লিংক
  };
}

async function saveSettings(s) {
  await settingsRef().set(s);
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

// বাটনের নাম, সাধারণ ইমোজি, চওড়া ও রং (success=সবুজ, danger=লাল, primary=নীল)
const BUTTONS = {
  video:   { icon: '🎦', label: 'ফুল ভিডিও লিংক',    pad: 6, style: 'danger' },
  howto:   { icon: '🛂', label: 'ভিডিও দেখার নিয়ম', pad: 5 },
  support: { icon: '💬', label: 'সাপোর্ট',            pad: 9 },
  group:   { icon: '🔗', label: 'আড্ডা গ্রুপ',         pad: 8 },
  channel: { icon: '♻️', label: 'বেকাপ চ্যানেল',      pad: 6 }
};

const DEFAULT_LINKS = {
  howto: HOWTO_LINK, support: SUPPORT_LINK, group: GROUP_LINK, channel: CHANNEL_LINK
};
const COLORS = { danger: '🔴 লাল', success: '🟢 সবুজ', primary: '🔵 নীল' };
const MAX_PAD = 15;

// প্যানেলে বদলানো থাকলে সেটা, না থাকলে আগের মান
function conf(key, s) {
  const own = (s.buttons && s.buttons[key]) || {};
  const b = BUTTONS[key];
  return {
    style: own.style || b.style || 'primary',
    pad: own.pad === undefined ? b.pad : own.pad,
    url: own.url || DEFAULT_LINKS[key] || ''
  };
}

// ফুল ভিডিও বাটনে পোস্টের লিংক যাবে, নাকি প্যানেলে দেওয়া লিংক
function usePostLink(s) {
  const own = (s.buttons && s.buttons.video) || {};
  return own.postLink !== undefined ? own.postLink : !own.url;
}

// এনিমেশন ইমোজি সেট থাকলে সাধারণ ইমোজির জায়গায় সেটা বসে
function button(key, url, s) {
  const b = BUTTONS[key];
  const c = conf(key, s);
  const id = s.emoji && s.emoji[key];
  const icon = id ? '<tg-emoji emoji-id="' + esc(id) + '">' + b.icon + '</tg-emoji>' : b.icon;
  return row(btn(wide(icon + ' ' + b.label, c.pad), url, c.style));
}

function buildBody(target, s) {
  const groupLink = conf('group', s).url;
  const supportLink = conf('support', s).url;
  // সাপোর্ট লিংক বদলালে উপরের Support ID লেখাও বদলাবে
  const user = supportLink.match(/^https:\/\/t\.me\/([A-Za-z0-9_]+)\/?$/);
  const supportId = user ? '@' + user[1] : SUPPORT_ID;
  const LINE = '<p>━━━━━━━━━━━━━━━━━━━━</p>';

  let body =
    '<h3>🔥 FULL VIDEO UPDATE 🔥</h3>' +
    LINE +
    '<p>🎬 Full Video দেখুন নিচের লিংকে 👇</p>' +
    button('video', target, s) +
    '<p>🔥 ভিডিও দেখার নিয়ম ⤵️</p>' +
    button('howto', conf('howto', s).url, s) +
    '<p>🤖 Support ID: ' + esc(supportId) + '</p>' +
    button('support', supportLink, s) +
    LINE +
    '<p>~~~~~I LOVE YOU ALL~~~~~</p>' +
    LINE +
    '<p>🔥 সবাই একটি করে রিয়েক্ট দিয়ে যাবেন।</p>';

  if (groupLink) {
    body +=
      '<p>💬 আড্ডা গ্রুপে যুক্ত হোন ⤵️</p>' +
      button('group', groupLink, s);
  }

  body +=
    LINE +
    '<p>📢 আমাদের সকল চ্যানেলের আপডেট পেতে যুক্ত থাকুন!</p>' +
    '<p>তাই নতুন নতুন ভিডিওর আপডেট পেতে অবশ্যই আমাদের এই চ্যানেলে জয়েন হয়ে থাকুন।</p>' +
    '<p>🔗 Channel Link:</p>' +
    button('channel', conf('channel', s).url, s) +
    LINE +
    '<p>❤️ ধন্যবাদ সবাইকে আমাদের সাথে থাকার জন্য!</p>';

  return body;
}

function buildPost(e, s) {
  const link = e.link.find(l => l.rel === 'alternate').href;
  const html = (e.content && e.content.$t) || '';
  let title = strip(e.title && e.title.$t);
  if (!title) title = strip(html).slice(0, 60) || 'নতুন পোস্ট';
  const videoLink = ALWAYS_USE_POST_LINK ? null : findVideoLink(html);
  const own = conf('video', s).url;
  const target = !usePostLink(s) && own ? own : videoLink || link;

  return {
    link, title, target, image: firstImage(e),
    body: buildBody(target, s),
    plainBody: buildBody(target, { ...s, emoji: {} })
  };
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
  let res = await sendRich(chat, post);
  // এনিমেশন ইমোজি Telegram না নিলে সাধারণ ইমোজি দিয়ে পাঠাবে
  if (res === 'fail' && post.body !== post.plainBody) {
    post.body = post.plainBody;
    res = await sendRich(chat, post);
  }
  if (res !== 'fail') return res;

  // শেষ উপায়: সাধারণ মেসেজ
  const r = await tg('sendMessage', {
    chat_id: chat,
    text: '📌 ' + post.title + '\n' + post.target,
    reply_markup: { inline_keyboard: [[{ text: '🎦 ফুল ভিডিও লিংক', url: post.target }]] }
  });
  if (isBlocked(r)) return 'blocked';
  return r.status === 200 ? 'ok' : 'error';
}

async function sendRich(chat, post) {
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

  return 'fail';
}

// ---------- এডমিন প্যানেল ----------
let adminState = null; // এডমিনের কাছ থেকে কী ইনপুটের অপেক্ষা

const kb = rows => ({ inline_keyboard: rows });
const cb = (text, data) => ({ text, callback_data: data });
const BACK = [cb('⬅️ পেছনে', 'menu')];

async function say(text, rows) {
  return tg('sendMessage', {
    chat_id: ADMIN_ID, text, parse_mode: 'HTML',
    reply_markup: rows ? kb(rows) : undefined
  });
}

// কিবোর্ড মেনু (মেসেজ বক্সের নিচে রঙিন বাটন)
const MENU = {
  '📰 ব্লগার': 'blogs',
  '📢 গ্রুপ/চ্যানেল': 'targets',
  '📤 পোস্ট পাঠান': 'post',
  '📣 সবাইকে মেসেজ': 'bc',
  '✅ ফরোয়ার্ড: চালু': 'toggle',
  '❌ ফরোয়ার্ড: বন্ধ': 'toggle',
  '🎨 বাটন সেটিংস': 'btns',
  '🎞 বাটন এনিমেশন': 'anim',
  '👁 টেস্ট পোস্ট': 'test',
  '🛠 এডমিন প্যানেল': 'menu'
};

function menuKeyboard(forward) {
  const k = (text, style) => ({ text, style });
  return {
    keyboard: [
      [k('📰 ব্লগার', 'primary'), k('📢 গ্রুপ/চ্যানেল', 'primary')],
      [k('📤 পোস্ট পাঠান', 'success'),
       forward ? k('✅ ফরোয়ার্ড: চালু', 'success') : k('❌ ফরোয়ার্ড: বন্ধ', 'danger')],
      [k('🎨 বাটন সেটিংস', 'primary'), k('🎞 বাটন এনিমেশন', 'primary')],
      [k('📣 সবাইকে মেসেজ', 'danger'), k('👁 টেস্ট পোস্ট', 'success')],
      [k('🛠 এডমিন প্যানেল', 'danger')]
    ],
    resize_keyboard: true,
    is_persistent: true
  };
}

async function showMenu() {
  adminState = null;
  const s = await getSettings();
  const users = (await db.collection('users').get()).size;
  await tg('sendMessage', {
    chat_id: ADMIN_ID,
    parse_mode: 'HTML',
    text:
      '🛠 <b>এডমিন প্যানেল</b>\n\n' +
      '👤 ইউজার: ' + users + '\n' +
      '📰 ব্লগ: ' + s.blogs.length + '\n' +
      '📢 গ্রুপ/চ্যানেল: ' + Object.keys(s.targets).length,
    reply_markup: menuKeyboard(s.forward)
  });
}

// সব ইউজারকে মেসেজ (ব্রডকাস্ট)
let broadcasting = false;
async function broadcast(method, messageId) {
  if (broadcasting) return say('⏳ আগের ব্রডকাস্ট এখনো চলছে।');
  broadcasting = true;
  try {
    const users = (await db.collection('users').get()).docs.map(d => d.id);
    await say('⏳ ' + users.length + ' জন ইউজারকে পাঠানো হচ্ছে...');
    let ok = 0, blocked = 0, failed = 0;
    for (const u of users) {
      const payload = { chat_id: u, from_chat_id: ADMIN_ID, message_id: messageId };
      let r = await tg(method, payload);
      if (r.status === 429) { // খুব দ্রুত হলে Telegram যতক্ষণ বলে অপেক্ষা
        await sleep(((r.retryAfter || 1) + 1) * 1000);
        r = await tg(method, payload);
      }
      if (r.status === 200) ok++;
      else if (isBlocked(r)) {
        blocked++;
        await db.collection('users').doc(u).delete();
      } else {
        failed++;
        console.log('broadcast failed:', u, r.desc);
      }
      await sleep(50);
    }
    await say('📣 <b>ব্রডকাস্ট শেষ</b>\n\n✅ পেয়েছে: ' + ok +
      '\n🚫 বট ব্লক করেছে (তালিকা থেকে বাদ): ' + blocked +
      '\n⚠️ ব্যর্থ: ' + failed);
  } finally {
    broadcasting = false;
  }
}

async function showBlogs() {
  adminState = null;
  const s = await getSettings();
  const rows = s.blogs.map((b, i) => [cb('🗑 ' + b.replace(/^https?:\/\//, ''), 'bdel:' + i)]);
  rows.push([cb('➕ নতুন ব্লগ যোগ করুন', 'badd')], BACK);
  await say('📰 <b>ব্লগ তালিকা</b>\nমুছতে ব্লগের নামে চাপ দিন।', rows);
}

async function showTargets() {
  adminState = null;
  const s = await getSettings();
  const rows = Object.entries(s.targets).map(([id, name]) => [cb('🗑 ' + name, 'tdel:' + id)]);
  rows.push([cb('➕ যোগ করুন', 'tadd')], BACK);
  await say('📢 <b>গ্রুপ/চ্যানেল তালিকা</b>\nমুছতে নামে চাপ দিন।', rows);
}

async function showAnim() {
  adminState = null;
  const s = await getSettings();
  const rows = Object.entries(BUTTONS).map(([k, b]) =>
    [cb((s.emoji[k] ? '✅ ' : '➕ ') + b.icon + ' ' + b.label, 'aset:' + k)]);
  rows.push([cb('🗑 সব এনিমেশন মুছুন', 'aclear')], BACK);
  await say('🎞 <b>বাটন এনিমেশন</b>\nবাটন বেছে নিন, তারপর একটা এনিমেটেড ইমোজি পাঠান।', rows);
}

async function showButtons() {
  adminState = null;
  const rows = Object.entries(BUTTONS).map(([k, b]) => [cb(b.icon + ' ' + b.label, 'bopt:' + k)]);
  rows.push(BACK);
  await say('🎨 <b>বাটন সেটিংস</b>\nযে বাটন বদলাতে চান সেটায় চাপ দিন।', rows);
}

async function showButton(key) {
  adminState = null;
  const s = await getSettings();
  const c = conf(key, s);
  const postOn = key === 'video' && usePostLink(s);
  const link = postOn
    ? 'পোস্টের লিংক' + (c.url ? '\nসেভ করা লিংক (এখন বন্ধ): ' + c.url : '')
    : c.url || 'নেই';
  await say(
    '<b>' + BUTTONS[key].icon + ' ' + BUTTONS[key].label + '</b>\n\n' +
    'রং: ' + COLORS[c.style] + '\n' +
    'সাইজ: ' + c.pad + ' / ' + MAX_PAD + '\n' +
    'লিংক: ' + esc(link),
    [
      Object.entries(COLORS).map(([style, name]) => cb(name, 'bcol:' + key + ':' + style)),
      [cb('➖ ছোট', 'bsize:' + key + ':-2'), cb('➕ বড়', 'bsize:' + key + ':2')],
      [cb(key === 'video' ? '🔗 চ্যানেল/অন্য লিংক বসান' : '🔗 লিংক বদলান', 'blink:' + key)],
      ...(key === 'video'
        ? [[cb(postOn ? '✅ পোস্টের লিংক: চালু' : '❌ পোস্টের লিংক: বন্ধ', 'bpost:video')]]
        : []),
      [cb('♻️ আগের মতো করুন', 'breset:' + key), cb('👁 টেস্ট পোস্ট', 'test')],
      [cb('⬅️ পেছনে', 'btns')]
    ]
  );
}

async function setButton(key, changes) {
  const s = await getSettings();
  s.buttons[key] = { ...s.buttons[key], ...changes };
  await saveSettings(s);
}

async function addTarget(chat) {
  const s = await getSettings();
  s.targets[String(chat.id)] = chat.title || chat.username || String(chat.id);
  await saveSettings(s);
  await say('✅ যোগ হয়েছে: <b>' + esc(s.targets[String(chat.id)]) + '</b>');
}

// এডমিন বটকে গ্রুপ/চ্যানেলে যোগ করলে নিজে থেকেই তালিকায় উঠবে
async function handleMember(u) {
  const id = String(u.chat.id);
  const status = u.new_chat_member.status;
  if (u.chat.type === 'private') return;

  if (status === 'left' || status === 'kicked') {
    const s = await getSettings();
    if (s.targets[id]) { delete s.targets[id]; await saveSettings(s); }
  } else if (String(u.from.id) === ADMIN_ID &&
             (status === 'administrator' || (status === 'member' && u.chat.type !== 'channel'))) {
    await addTarget(u.chat);
  }
}

async function handleCallback(q) {
  await tg('answerCallbackQuery', { callback_query_id: q.id });
  if (String(q.from.id) !== ADMIN_ID) return;
  return runAdmin(q.data, q.message);
}

async function runAdmin(data, message) {
  const [cmd, ...rest] = data.split(':');
  const arg = rest.join(':');

  if (cmd === 'menu') return showMenu();
  if (cmd === 'blogs') return showBlogs();
  if (cmd === 'targets') return showTargets();
  if (cmd === 'anim') return showAnim();
  if (cmd === 'btns') return showButtons();

  const [key, value] = rest;
  if (BUTTONS[key]) {
    if (cmd === 'bopt') return showButton(key);
    if (cmd === 'bcol' && COLORS[value]) {
      await setButton(key, { style: value });
      return showButton(key);
    }
    if (cmd === 'bsize') {
      const pad = conf(key, await getSettings()).pad + Number(value);
      await setButton(key, { pad: Math.min(MAX_PAD, Math.max(0, pad)) });
      return showButton(key);
    }
    if (cmd === 'bpost' && key === 'video') {
      const s = await getSettings();
      const on = usePostLink(s);
      // বন্ধ করতে চাইলে আগে একটা লিংক লাগবে
      if (on && !conf('video', s).url) {
        adminState = { type: 'link', key };
        return say('পোস্টের লিংক বন্ধ করলে কোন লিংক যাবে? চ্যানেল বা অন্য যেকোনো লিংক পাঠান।\n\nবাতিল: /cancel');
      }
      await setButton('video', { postLink: !on });
      return showButton(key);
    }
    if (cmd === 'blink') {
      adminState = { type: 'link', key };
      return say('<b>' + BUTTONS[key].label + '</b> বাটনের নতুন লিংক পাঠান।\n\nবাতিল: /cancel');
    }
    if (cmd === 'breset') {
      const s = await getSettings();
      delete s.buttons[key];
      await saveSettings(s);
      return showButton(key);
    }
  }

  if (cmd === 'badd') {
    adminState = { type: 'blog' };
    return say('ব্লগের লিংক পাঠান।\nযেমন: https://example.blogspot.com\n\nবাতিল: /cancel');
  }
  if (cmd === 'bdel') {
    const s = await getSettings();
    s.blogs.splice(Number(arg), 1);
    await saveSettings(s);
    return showBlogs();
  }
  if (cmd === 'tadd') {
    adminState = { type: 'target' };
    return say('বটকে আগে চ্যানেল/গ্রুপে <b>এডমিন</b> করুন।\nতারপর @username অথবা -100 দিয়ে শুরু চ্যাট আইডি পাঠান, অথবা চ্যানেলের একটা পোস্ট এখানে ফরোয়ার্ড করুন।\n\nবাতিল: /cancel');
  }
  if (cmd === 'tdel') {
    const s = await getSettings();
    delete s.targets[arg];
    await saveSettings(s);
    return showTargets();
  }
  if (cmd === 'toggle') {
    const s = await getSettings();
    s.forward = !s.forward;
    await saveSettings(s);
    return showMenu();
  }
  if (cmd === 'post') {
    const s = await getSettings();
    if (!s.forward) return say('❌ ফরোয়ার্ড বন্ধ আছে। আগে /admin থেকে চালু করুন।');
    adminState = { type: 'post' };
    return say('যে পোস্ট পাঠাতে চান সেটা এখানে পাঠান বা ফরোয়ার্ড করুন।\n\nবাতিল: /cancel');
  }
  if (cmd === 'bc') {
    adminState = { type: 'broadcast' };
    return say('সব ইউজারকে যে মেসেজ পাঠাতে চান সেটা পাঠান (লেখা, ছবি বা ভিডিও)।\n\nবাতিল: /cancel');
  }
  if (cmd === 'bfw' || cmd === 'bcp') {
    // একই বাটনে দুইবার চাপলে যেন দুইবার না যায়
    await tg('editMessageReplyMarkup', { chat_id: ADMIN_ID, message_id: message.message_id });
    return broadcast(cmd === 'bfw' ? 'forwardMessage' : 'copyMessage', Number(arg));
  }
  if (cmd === 'fw' || cmd === 'cp') {
    // একই বাটনে দুইবার চাপলে যেন দুইবার না যায়
    await tg('editMessageReplyMarkup', { chat_id: ADMIN_ID, message_id: message.message_id });
    const s = await getSettings();
    if (!s.forward) return say('❌ ফরোয়ার্ড বন্ধ আছে।');
    const method = cmd === 'fw' ? 'forwardMessage' : 'copyMessage';
    let ok = 0;
    const failed = [];
    for (const [id, name] of Object.entries(s.targets)) {
      const r = await tg(method, { chat_id: id, from_chat_id: ADMIN_ID, message_id: Number(arg) });
      if (r.status === 200) ok++; else failed.push(esc(name) + ': ' + esc(r.desc));
      await sleep(100);
    }
    return say('📤 পাঠানো হয়েছে: ' + ok + (failed.length ? '\n\n⚠️ ব্যর্থ:\n' + failed.join('\n') : ''));
  }
  if (cmd === 'aset' && BUTTONS[arg]) {
    adminState = { type: 'emoji', key: arg };
    return say('<b>' + BUTTONS[arg].label + '</b> বাটনের জন্য একটা এনিমেটেড ইমোজি পাঠান।\n\nবাতিল: /cancel');
  }
  if (cmd === 'aclear') {
    const s = await getSettings();
    s.emoji = {};
    await saveSettings(s);
    return showAnim();
  }
  if (cmd === 'test') {
    const s = await getSettings();
    if (!s.blogs.length) return say('আগে একটা ব্লগ যোগ করুন।');
    const entries = await fetchEntries(s.blogs[0]);
    if (!entries.length) return say('ব্লগে কোনো পোস্ট নেই।');
    await sendPost(ADMIN_ID, buildPost(entries[0], s));
  }
}

// এডমিনের পাঠানো ইনপুট (ব্লগ লিংক, চ্যানেল, পোস্ট, ইমোজি)
async function handleAdminInput(m) {
  const state = adminState;
  const text = (m.text || '').trim();

  if (state.type === 'link') {
    let url = text.startsWith('@') ? 'https://t.me/' + text.slice(1) : text;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (/\s/.test(text) || !/^https?:\/\/[^\/]+\.[^\/]+/i.test(url)) {
      return say('⚠️ সঠিক লিংক পাঠান অথবা /cancel দিন।');
    }
    // ফুল ভিডিওতে নতুন লিংক দিলে পোস্টের লিংক নিজে থেকে বন্ধ হবে
    await setButton(state.key, state.key === 'video' ? { url, postLink: false } : { url });
    return showButton(state.key);
  }

  if (state.type === 'blog') {
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text).origin;
      const entries = await fetchEntries(url);
      const s = await getSettings();
      if (s.blogs.includes(url)) return say('এই ব্লগ আগেই যোগ করা আছে।');
      await markSeen(url, entries[0]); // পুরনো পোস্ট পাঠাবে না
      s.blogs.push(url);
      await saveSettings(s);
      adminState = null;
      await subscribeBlog(url);
      return say('✅ ব্লগ যোগ হয়েছে: ' + esc(url), [BACK]);
    } catch (e) {
      console.log('add blog failed:', e.message);
      return say('⚠️ এটা ব্লগার ব্লগ হিসেবে পড়া যাচ্ছে না। সঠিক লিংক দিন বা /cancel দিন।');
    }
  }

  if (state.type === 'target') {
    const origin = m.forward_origin;
    const ref = origin && origin.chat ? origin.chat.id : text;
    const r = await tg('getChat', { chat_id: ref });
    if (r.status !== 200 || r.result.type === 'private') {
      return say('⚠️ চ্যানেল/গ্রুপ পাওয়া যায়নি। বটকে এডমিন করে আবার পাঠান বা /cancel দিন।');
    }
    adminState = null;
    return addTarget(r.result);
  }

  if (state.type === 'post') {
    adminState = null;
    return say('কীভাবে পাঠাবো?', [
      [cb('📤 ফরোয়ার্ড', 'fw:' + m.message_id), cb('📝 নাম ছাড়া কপি', 'cp:' + m.message_id)],
      BACK
    ]);
  }

  if (state.type === 'broadcast') {
    adminState = null;
    return say('সব ইউজারকে পাঠাবেন?', [
      [cb('📤 ফরোয়ার্ড', 'bfw:' + m.message_id), cb('📝 নাম ছাড়া কপি', 'bcp:' + m.message_id)],
      [cb('❌ বাতিল', 'menu')]
    ]);
  }

  if (state.type === 'emoji') {
    const ent = (m.entities || []).find(x => x.type === 'custom_emoji');
    if (!ent) return say('⚠️ এটা এনিমেটেড কাস্টম ইমোজি না। আবার পাঠান বা /cancel দিন।');
    const test = await tg('sendRichMessage', {
      chat_id: ADMIN_ID,
      rich_message: { html: button(state.key, BLOG, { emoji: { [state.key]: ent.custom_emoji_id } }) }
    });
    if (test.status !== 200) {
      return say('⚠️ Telegram এই ইমোজি নিচ্ছে না: ' + esc(test.desc));
    }
    const s = await getSettings();
    s.emoji[state.key] = ent.custom_emoji_id;
    await saveSettings(s);
    adminState = null;
    return say('✅ সেভ হয়েছে।', [[cb('🎞 আরেকটা সেট করুন', 'anim')], BACK]);
  }
}

// ---------- ইউজারের কমান্ড ----------
async function handleUpdate(update) {
  if (update.callback_query) return handleCallback(update.callback_query);
  if (update.my_chat_member) return handleMember(update.my_chat_member);

  const m = update.message;
  if (!m || m.chat.type !== 'private') return;
  const id = String(m.chat.id);

  if (id === ADMIN_ID) {
    if (m.text === '/admin') return showMenu();
    if (Object.prototype.hasOwnProperty.call(MENU, m.text)) {
      adminState = null;
      return runAdmin(MENU[m.text]);
    }
    if (m.text === '/cancel') { adminState = null; return say('বাতিল করা হয়েছে।', [BACK]); }
    if (adminState && !(m.text === '/start' || m.text === '/stop')) return handleAdminInput(m);
  }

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

    const s = await getSettings();
    await tg('sendMessage', {
      chat_id: id,
      text: welcome,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🌐 ব্লগ ভিজিট করুন', url: BLOG }],
          [
            { text: '🎓 দেখার নিয়ম', url: conf('howto', s).url },
            { text: '💬 সাপোর্ট', url: conf('support', s).url }
          ]
        ]
      }
    });
    if (id === ADMIN_ID) await showMenu();
  }
}

// ---------- নতুন পোস্ট চেক ----------
async function fetchEntries(blog) {
  const res = await fetch(blog + '/feeds/posts/default?alt=json&max-results=5&t=' + Date.now());
  const data = await res.json();
  return data.feed.entry || [];
}

// প্রতিটা ব্লগের শেষ পোস্ট আলাদা করে মনে রাখে
function metaRef(blog) {
  return db.doc(blog === BLOG ? 'meta/last' : 'meta/blog_' + Buffer.from(blog).toString('base64url'));
}

async function markSeen(blog, entry) {
  await metaRef(blog).set(entry
    ? { id: entry.id.$t, at: Date.parse(entry.published.$t) }
    : { id: 'none', at: 0 });
}

let checking = false;
async function checkPosts() {
  if (checking) return;
  checking = true;
  try {
    const s = await getSettings();
    for (const blog of s.blogs) {
      try {
        await checkBlog(blog, s);
      } catch (err) {
        console.error('checkBlog error:', blog, err);
      }
    }
  } catch (err) {
    console.error('checkPosts error:', err);
  } finally {
    checking = false;
  }
}

async function checkBlog(blog, s) {
  const snap = await metaRef(blog).get();
  const last = snap.exists ? snap.data() : null;

  const entries = await fetchEntries(blog);
  if (!entries.length) return;
  if (!last) return markSeen(blog, entries[0]);

  const fresh = [];
  for (const e of entries) {
    if (e.id.$t === last.id) break;
    // শেষ পোস্ট মুছে ফেললে পুরনোগুলো যেন আবার না যায়
    if (last.at && Date.parse(e.published.$t) <= last.at) break;
    fresh.push(e);
  }
  if (!fresh.length) return;
  await markSeen(blog, entries[0]);

  const users = (await db.collection('users').get()).docs.map(d => d.id);
  const blocked = new Set();
  for (const e of fresh.reverse()) {
    const post = buildPost(e, s);
    for (const u of users) {
      if (blocked.has(u)) continue;
      const res = await sendPost(u, post);
      if (res === 'blocked') blocked.add(u);
      await sleep(50);
    }
    if (s.forward) {
      for (const t of Object.keys(s.targets)) {
        const res = await sendPost(t, post);
        if (res !== 'ok') console.log('forward failed:', t, res);
        await sleep(100);
      }
    }
  }
  for (const u of blocked) await db.collection('users').doc(u).delete();
}

// ---------- WebSub (তাৎক্ষণিক সংকেত) ----------
async function subscribeBlog(blog) {
  if (!process.env.RENDER_EXTERNAL_URL) return;
  try {
    const r = await fetch(HUB, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        'hub.mode': 'subscribe',
        'hub.topic': blog + '/feeds/posts/default',
        'hub.callback': process.env.RENDER_EXTERNAL_URL + '/websub/' + SECRET,
        'hub.verify': 'async',
        'hub.lease_seconds': '432000'
      })
    });
    console.log('WebSub subscribe:', blog, r.status, (await r.text()).slice(0, 200));
  } catch (e) {
    console.error('WebSub subscribe error:', e);
  }
}

let lastSub = 0;
async function subscribeHub() {
  if (Date.now() - lastSub < 12 * 3600 * 1000) return; // ১২ ঘণ্টায় একবার নবায়ন
  lastSub = Date.now();
  try {
    for (const blog of (await getSettings()).blogs) await subscribeBlog(blog);
  } catch (e) {
    console.error('subscribeHub error:', e);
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
    const r = await fetch(API + '/setWebhook?url=' + encodeURIComponent(url) +
      '&allowed_updates=' + encodeURIComponent(JSON.stringify(['message', 'callback_query', 'my_chat_member'])));
    console.log('setWebhook:', await r.text());
    subscribeHub();
  }
});
