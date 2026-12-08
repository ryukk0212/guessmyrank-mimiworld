require('dotenv').config();
const express = require("express"), multer = require("multer"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require("@aws-sdk/client-s3");

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const OWNERS = ["1511466511611461845", "1247495035361038410", "1305652757578907720"];
const D_ID = process.env.DISCORD_CLIENT_ID || "", D_SECRET = process.env.DISCORD_CLIENT_SECRET || "";
const REDIRECT = process.env.DISCORD_REDIRECT_URI || "http://localhost:" + PORT + "/auth/discord/callback";
const SECURE = REDIRECT.startsWith("https://");
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");

const RANKS = ["Fer","Bronze","Argent","Or","Platine","Diamant","Ascendant","Immortel","Radiant"];
const id = () => crypto.randomBytes(6).toString("hex");
const clean = (s, n = 40) => String(s || "").trim().slice(0, n);

const s3 = new S3Client({ endpoint: `https://${process.env.B2_ENDPOINT}`, region: process.env.B2_REGION, credentials: { accessKeyId: process.env.B2_KEY_ID, secretAccessKey: process.env.B2_APP_KEY } });

async function uploadToB2(file, prefix = "") {
  const fileKey = `${prefix}${id()}${path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, "")}`;
  await s3.send(new PutObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: fileKey, Body: file.buffer, ContentType: file.mimetype }));
  return `https://${process.env.B2_BUCKET_NAME}.${process.env.B2_ENDPOINT}/${fileKey}`;
}

let db = { clips: [], votes: [], reports: [], bans: [], shadowbans: [], comments: [], bugs: [], users: {} };
async function loadDb() {
  try {
    const data = await s3.send(new GetObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: "db.json" }));
    db = JSON.parse(await data.Body.transformToString());
    if (!db.reports) db.reports = []; if (!db.bans) db.bans = []; if (!db.shadowbans) db.shadowbans = []; if (!db.comments) db.comments = []; if (!db.bugs) db.bugs = [];
    if (!db.users) db.users = {}; // NOUVEAU : Base de données utilisateurs pour l'ELO
  } catch (err) { console.log("Nouvelle DB initialisée"); }
}

const DEF = { name: "Mimi World", tagline: "GUESS MY RANK · VALORANT", accent: "#b026ff", bg: "#050005", bgImage: "", blur: 18, dim: 0.6, favicon: "", violetFilter: true,
  submitBlocks: ["clip","rank","identity","platform","send"].map(id => ({ id, w: id === "send" ? "full" : "half" })), playBlocks: ["filters","info","video","ranks"],
  patchnotes: [{ version: "v3.0", date: new Date().toISOString().split('T')[0], title: "Nouveautés !", changes: ["Système ELO", "Profils publics"] }],
  links: [
    { id: "discord", label: "REJOINDRE LE DISCORD", sub: "La commu", url: "https://discord.gg/eEKvZJT47E", color: "#b026ff", icon: "💬", iconImg: "/logos/discord.png", pos: "bottom", big: true },
    { id: "twitch", label: "Twitch", sub: "Les lives", url: "https://www.twitch.tv/mimiithegoat", color: "#9146FF", icon: "🎮", iconImg: "/logos/twitch.png", pos: "bottom", big: false }
  ] };

let settings = DEF;
async function loadSettings() {
  try {
    const data = await s3.send(new GetObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: "settings.json" }));
    settings = { ...DEF, ...JSON.parse(await data.Body.transformToString()) };
  } catch (err) { if (fs.existsSync(SET)) settings = { ...DEF, ...JSON.parse(fs.readFileSync(SET, "utf8")) }; }
}

loadDb(); loadSettings();

const save = async () => { try { await s3.send(new PutObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: "db.json", Body: JSON.stringify(db), ContentType: "application/json" })); } catch(e) {} };
const saveSettings = async () => { try { fs.writeFileSync(SET, JSON.stringify(settings)); await s3.send(new PutObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: "settings.json", Body: JSON.stringify(settings), ContentType: "application/json" })); } catch(e) {} };

const upload = multer({ storage: multer.memoryStorage(), fileFilter: (_, file, cb) => cb(null, /^video\//.test(file.mimetype)) });
const uploadBug = multer({ storage: multer.memoryStorage(), fileFilter: (_, file, cb) => cb(null, /^(image|video)\//.test(file.mimetype)) });

app.post("/api/bugs", uploadBug.single("media"), async (req, res) => {
  if(!req.body.desc) return res.status(400).json({ error: "Desc requise" });
  let mediaUrl = ""; if (req.file) { try { mediaUrl = await uploadToB2(req.file, "bugs/"); } catch (err) { return res.status(500).json({ error: "Err" }); } }
  db.bugs.push({ id: id(), pseudo: clean(req.body.pseudo, 20) || "Anonyme", desc: clean(req.body.desc, 500), media: mediaUrl, date: Date.now() });
  await save(); res.json({ ok: true });
});

const pubImgUp = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (_, f, cb) => cb(null, /^image\/(png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(f.mimetype)) });
app.post("/api/upload-avatar", pubImgUp.single("img"), async (req, res) => { if (!req.file) return res.status(400).json({ error: "Inv" }); try { res.json({ url: await uploadToB2(req.file, "avatars/") }); } catch (err) { res.status(500).json({ error: "Err" }); } });

app.get("/api/clips", (req, res) => { const me = clean(req.query.uid, 40); res.json(db.clips.filter(c => !me || c.uid !== me).map(({ id, pseudo, platform, yt, url, medal, smurf, created }) => ({ id, pseudo, platform, yt, url, medal, smurf, created }))); });

app.post("/api/clips", upload.single("video"), async (req, res) => {
  const b = req.body, rank = clean(b.rank), uid = clean(b.uid, 40), smurf = b.smurf === "true";
  const isBanned = db.bans.some(ban => ban.uid === uid || (ban.ip && ban.ip === (req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress)));
  if (isBanned) return res.status(403).json({ error: "Banni." });
  if (!RANKS.includes(rank) || !clean(b.pseudo) || !["PC", "Console"].includes(b.platform)) return res.status(400).json({ error: "Invalide" });

  let videoUrl, videoYt, videoMedal;
  if (req.file) { try { videoUrl = await uploadToB2(req.file, "videos/"); } catch (err) { return res.status(500).json({ error: "Err" }); } } 
  else if (b.medal) videoMedal = b.medal; else videoYt = clean(b.yt, 11);

  db.clips.push({ id: id(), uid, ip: req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress, pseudo: clean(b.pseudo), discord: clean(b.discord), platform: b.platform, rank, div: rank === "Radiant" ? 0 : Math.min(3, Math.max(1, +b.div || 1)), yt: videoYt, url: videoUrl, medal: videoMedal, smurf, created: Date.now() });
  await save(); res.json({ ok: true });
});

// NOUVEAU : Calcul de l'ELO lors du vote
app.post("/api/clips/:id/vote", async (req, res) => {
  const c = db.clips.find(x => x.id === req.params.id), rank = req.body.rank, uid = clean(req.body.uid, 40), pseudo = clean(req.body.pseudo, 20) || "Anonyme", avatar = clean(req.body.avatar, 100) || "";
  if (!c || !RANKS.includes(rank) || !uid) return res.status(400).json({ error: "Inv" });
  
  let v = db.votes.find(x => x.clip === c.id && x.uid === uid);
  if (!v) { v = { clip: c.id, uid, pseudo, avatar, rank }; db.votes.push(v); } else { v.pseudo = pseudo; v.avatar = avatar; v.rank = rank; }
  
  // GESTION ELO
  if (!db.users[uid]) db.users[uid] = { pseudo, avatar, elo: 0, correct: 0, total: 0, streak: 0 };
  let u = db.users[uid]; u.pseudo = pseudo; u.avatar = avatar;
  
  const isCorrect = (v.rank === c.rank);
  if (isCorrect) { u.elo += 25; u.correct++; u.streak++; } 
  else { u.elo = Math.max(0, u.elo - 15); u.streak = 0; }
  u.total++;

  await save();
  const tally = Object.fromEntries(RANKS.map(r => [r, 0]));
  db.votes.filter(x => x.clip === c.id && !db.shadowbans.some(sb => sb.uid === x.uid)).forEach(x => tally[x.rank]++);
  
  res.json({ mine: v.rank, rank: c.rank, div: c.div, smurf: c.smurf, tally, user: u });
});

app.get("/api/clips/:id/comments", (req, res) => { res.json(db.comments.filter(c => c.clip === req.params.id).slice(-10)); });
app.post("/api/clips/:id/comment", async (req, res) => {
  if (!db.clips.find(x => x.id === req.params.id)) return res.status(404).json({ error: "404" });
  if (!req.body.text) return res.status(400).json({ error: "Vide" });
  db.comments.push({ id: id(), clip: req.params.id, pseudo: clean(req.body.pseudo, 20) || "Anonyme", text: clean(req.body.text, 150), date: Date.now() });
  await save(); res.json({ ok: true });
});

// NOUVEAU : Leaderboard trié par ELO
app.get("/api/leaderboard", (req, res) => {
  const list = Object.values(db.users).sort((a, b) => b.elo - a.elo).slice(0, 50);
  res.json(list);
});

// NOUVEAU : Route Profil Public
app.get("/api/user/:pseudo", (req, res) => {
  const u = Object.values(db.users).find(x => x.pseudo.toLowerCase() === req.params.pseudo.toLowerCase());
  if(!u) return res.status(404).json({ error: "Joueur introuvable" });
  const userClips = db.clips.filter(c => c.pseudo.toLowerCase() === req.params.pseudo.toLowerCase());
  res.json({ user: u, clips: userClips });
});

app.post("/api/clips/:id/report", async (req, res) => {
  if (!db.clips.find(x => x.id === req.params.id)) return res.status(404).json({ error: "404" });
  db.reports.push({ id: id(), clip: req.params.id, reason: clean(req.body.reason, 100) || "Non précisé", date: Date.now() });
  await save(); res.json({ ok: true });
});

const SET = path.join(__dirname, "data", "settings.json");
const col = (v, d) => /^#[0-9a-f]{6}$/i.test(v) ? v : d;
const img = v => /^(https?:\/\/\S+|\/logos\/[\w.-]+\.png)$/i.test(v) ? v : ""; 
const lnk = v => /^(https?:\/\/|mailto:)\S+$/i.test(String(v)) ? String(v).slice(0, 500) : "";
const uniq = (arr, ids, f) => { const o = []; (Array.isArray(arr) ? arr : []).forEach(x => { const i = f(x); if (ids.includes(i) && !o.find(y => f(y) === i)) o.push(x); }); ids.forEach(i => { if (!o.find(y => f(y) === i)) o.push(i); }); return o; };

function sanitize(b = {}) {
  const sIds = ["clip","rank","identity","platform","send"];
  const sb = uniq((b.submitBlocks || []).filter(x => x && x.id), sIds, x => x.id || x).map(x => typeof x === "string" ? { id: x, w: "half" } : { id: x.id, w: x.w === "full" ? "full" : "half" });
  return { name: clean(b.name, 40) || DEF.name, tagline: clean(b.tagline, 60), accent: col(b.accent, DEF.accent), bg: col(b.bg, DEF.bg),
    bgImage: img(b.bgImage), favicon: img(b.favicon), blur: Math.min(80, Math.max(0, +b.blur || 0)), dim: Math.min(0.95, Math.max(0, +b.dim || 0)), violetFilter: !!b.violetFilter,
    submitBlocks: sb, playBlocks: uniq(b.playBlocks, DEF.playBlocks, x => x),
    patchnotes: (Array.isArray(b.patchnotes) ? b.patchnotes : DEF.patchnotes).map(p => ({ version: clean(p.version, 20) || "v1.0", date: clean(p.date, 20) || new Date().toISOString().split('T')[0], title: clean(p.title, 100), changes: (Array.isArray(p.changes) ? p.changes : []).map(c => clean(c, 200)).filter(Boolean) })),
    links: (Array.isArray(b.links) ? b.links : []).slice(0, 20).map(l => ({ id: clean(l.id, 20) || id(), label: clean(l.label, 60), sub: clean(l.sub, 100), url: lnk(l.url), color: col(l.color, "#b026ff"), icon: clean(l.icon, 4), iconImg: img(l.iconImg), pos: l.pos === "top" ? "top" : "bottom", big: !!l.big, w: Math.min(460, Math.max(0, Math.round(+l.w || 0))) >= 80 ? Math.min(460, Math.round(+l.w)) : 0, h: Math.min(200, Math.max(0, Math.round(+l.h || 0))) >= 40 ? Math.min(200, Math.round(+l.h)) : 0 })) };
}

const sign = v => crypto.createHmac("sha256", SESSION_SECRET).update(v).digest("base64url");
const mk = o => { const p = Buffer.from(JSON.stringify(o)).toString("base64url"); return p + "." + sign(p); };
const rd = t => { try { const [p, g] = String(t).split("."); const a = Buffer.from(sign(p)), b = Buffer.from(g || ""); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null; const o = JSON.parse(Buffer.from(p, "base64url").toString()); return o.exp > Date.now() ? o : null; } catch { return null; } };
const cookies = req => Object.fromEntries(String(req.headers.cookie || "").split(";").map(x => x.trim().split(/=(.*)/s).slice(0, 2)).filter(x => x[0]));
const setC = (res, n, v, age) => res.append("Set-Cookie", `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${SECURE ? "; Secure" : ""}`);
const session = req => { const o = rd(cookies(req).sess); return o && OWNERS.includes(o.id) ? o : null; };
const auth = (req, res, next) => session(req) ? next() : res.sendStatus(401);

app.get("/auth/discord", (req, res) => { if (!D_ID || !D_SECRET) return res.status(500).send("Err"); const state = crypto.randomBytes(16).toString("hex"); setC(res, "st", mk({ state, exp: Date.now() + 600000 }), 600); res.redirect("https://discord.com/oauth2/authorize?" + new URLSearchParams({ client_id: D_ID, response_type: "code", redirect_uri: REDIRECT, scope: "identify", state, prompt: "consent" })); });
app.get("/auth/discord/callback", async (req, res) => {
  const st = rd(cookies(req).st); setC(res, "st", "", 0); if (!st || !req.query.code || st.state !== req.query.state) return res.redirect("/admin?err=state");
  try {
    const t = await fetch("https://discord.com/api/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: D_ID, client_secret: D_SECRET, grant_type: "authorization_code", code: String(req.query.code), redirect_uri: REDIRECT }) }).then(r => r.json());
    if (!t.access_token) return res.redirect("/admin?err=token");
    const u = await fetch("https://discord.com/api/users/@me", { headers: { Authorization: "Bearer " + t.access_token } }).then(r => r.json());
    if (!u.id || !OWNERS.includes(u.id)) return res.redirect("/admin?err=denied");
    setC(res, "sess", mk({ id: u.id, name: u.global_name || u.username, avatar: u.avatar || "", exp: Date.now() + 604800000 }), 604800); res.redirect("/admin");
  } catch { res.redirect("/admin?err=token"); }
});
app.post("/auth/logout", (_, res) => { setC(res, "sess", "", 0); res.json({ ok: true }); });
app.get("/api/admin/me", (req, res) => { const o = session(req); if (!o) return res.sendStatus(401); res.json({ id: o.id, name: o.name, avatar: o.avatar ? `https://cdn.discordapp.com/avatars/${o.id}/${o.avatar}.png?size=128` : "", owner: o.id === OWNERS[0] }); });

const imgUp = multer({ storage: multer.memoryStorage(), fileFilter: (_, f, cb) => cb(null, /^image\//.test(f.mimetype)) });
app.get("/api/settings", (_, r) => r.json(settings));
app.get("/admin", (_, r) => r.sendFile(path.join(__dirname, "public", "admin.html")));

app.put("/api/admin/settings", auth, async (req, res) => { settings = sanitize(req.body); await saveSettings(); res.json(settings); });
app.post("/api/admin/upload", auth, imgUp.single("img"), async (req, res) => { if (!req.file) return res.status(400).json({ error: "Inv" }); try { res.json({ url: await uploadToB2(req.file, "images/") }); } catch(err) { res.status(500).json({ error: "Err" }); } });
app.get("/api/admin/data", auth, (_, res) => res.json({ clips: db.clips, reports: db.reports, bans: db.bans, shadowbans: db.shadowbans, comments: db.comments, bugs: db.bugs }));

app.post("/api/admin/ban", auth, async (req, res) => { const { uid, ip, pseudo } = req.body; if (!db.bans.some(b => (uid && b.uid === uid) || (ip && b.ip === ip))) { db.bans.push({ id: id(), uid, ip, pseudo, date: Date.now() }); await save(); } res.json({ ok: true }); });
app.delete("/api/admin/bans/:id", auth, async (req, res) => { db.bans = db.bans.filter(b => b.id !== req.params.id); await save(); res.json({ ok: true }); });
app.post("/api/admin/shadowban", auth, async (req, res) => { const { uid, pseudo } = req.body; if (!db.shadowbans.some(b => b.uid === uid)) { db.shadowbans.push({ uid, pseudo, date: Date.now() }); await save(); } res.json({ ok: true }); });
app.delete("/api/admin/shadowbans/:uid", auth, async (req, res) => { db.shadowbans = db.shadowbans.filter(b => b.uid !== req.params.uid); await save(); res.json({ ok: true }); });
app.delete("/api/admin/clips/:id", auth, async (req, res) => { db.clips = db.clips.filter(x => x.id !== req.params.id); db.votes = db.votes.filter(v => v.clip !== req.params.id); db.reports = db.reports.filter(r => r.clip !== req.params.id); db.comments = db.comments.filter(x => x.clip !== req.params.id); await save(); res.json({ ok: true }); });
app.delete("/api/admin/reports/:id", auth, async (req, res) => { db.reports = db.reports.filter(r => r.id !== req.params.id); await save(); res.json({ ok: true }); });
app.delete("/api/admin/comments/:id", auth, async (req, res) => { db.comments = db.comments.filter(c => c.id !== req.params.id); await save(); res.json({ ok: true }); });
app.delete("/api/admin/bugs/:id", auth, async (req, res) => { db.bugs = db.bugs.filter(b => b.id !== req.params.id); await save(); res.json({ ok: true }); });

// --- API SECRÈTE POUR LE BOT ---
const botAuth = (req, res, next) => { if (req.headers['x-api-key'] === process.env.BOT_API_KEY) next(); else res.status(403).json({ error: "Accès refusé." }); };
app.get("/api/bot/data", botAuth, (req, res) => res.json({ clips: db.clips, reports: db.reports, bugs: db.bugs, bans: db.bans, shadowbans: db.shadowbans }));
app.delete("/api/bot/clips/:id", botAuth, async (req, res) => { db.clips = db.clips.filter(x => x.id !== req.params.id); db.votes = db.votes.filter(v => v.clip !== req.params.id); await save(); res.json({ ok: true }); });
app.post("/api/bot/patchnotes", botAuth, async (req, res) => { settings.patchnotes.unshift(req.body); await saveSettings(); res.json({ ok: true }); });
app.post("/api/bot/shadowban", botAuth, async (req, res) => { const { uid, pseudo } = req.body; if (!uid) return res.status(400).json({ error: "UID requis" }); if (!db.shadowbans.some(b => b.uid === uid)) { db.shadowbans.push({ uid, pseudo, date: Date.now() }); await save(); } res.json({ ok: true }); });
app.post("/api/bot/addlink", botAuth, async (req, res) => { const { label, url } = req.body; if(!label || !url) return res.status(400).json({ error: "Nom et URL requis" }); settings.links.push({ id: "l" + Date.now(), label, sub: "Lien ajouté via Discord", url, color: "#b026ff", icon: "🔗", iconImg: "", pos: "bottom", big: false }); await saveSettings(); res.json({ ok: true }); });
app.delete("/api/bot/reports/:id", botAuth, async (req, res) => { db.reports = db.reports.filter(r => r.id !== req.params.id); await save(); res.json({ ok: true }); });
app.delete("/api/bot/bugs/:id", botAuth, async (req, res) => { db.bugs = db.bugs.filter(b => b.id !== req.params.id); await save(); res.json({ ok: true }); });
app.delete("/api/bot/shadowbans/:uid", botAuth, async (req, res) => { db.shadowbans = db.shadowbans.filter(b => b.uid !== req.params.uid); await save(); res.json({ ok: true }); });
app.post("/api/bot/appearance", botAuth, async (req, res) => { const { name, accent } = req.body; if (name) settings.name = name; if (accent) settings.accent = accent; await saveSettings(); res.json({ ok: true, settings }); });
app.post("/api/bot/ban", botAuth, async (req, res) => { 
  const { uid, pseudo } = req.body; 
  if(!uid) return res.status(400).json({ error: "UID requis" });
  if (!db.bans.some(b => b.uid === uid)) { 
    db.bans.push({ id: id(), uid, pseudo, date: Date.now() }); 
    await save(); 
  } 
  res.json({ ok: true }); 
});
app.listen(PORT, () => console.log("Mimi World sur http://localhost:" + PORT));