const express = require("express");
const nodemailer = require("nodemailer");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 4002;
const UPLOADS_DIR = path.join(__dirname, "uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
// Aggiungi qui le email degli enti se disponibili
const DESTINATIONS = {
  "comune-verona-key-2026": { name: "Comune di Verona",  dept: "Ambiente", email: process.env.DEST1_EMAIL },
  "arpa-veneto-key-2026":   { name: "ARPA Veneto",       dept: "Monitoraggio", email: process.env.DEST2_EMAIL },
  "protciv-key-2026":       { name: "Protezione Civile", dept: "Emergenze", email: process.env.DEST3_EMAIL },
};

const STATUS_TAGS = [
  { id: "urgente",     label: "Urgente",        color: "#f85149", bg: "#3d0c0c" },
  { id: "importante",  label: "Importante",     color: "#fb8c00", bg: "#3d2200" },
  { id: "da_valutare", label: "Da valutare",    color: "#58a6ff", bg: "#0c2340" },
  { id: "sopralluogo", label: "Sopralluogo",    color: "#e3b341", bg: "#2d2008" },
  { id: "inoltrare",   label: "Inoltrare a...", color: "#c9b89a", bg: "#2a2218" },
  { id: "richiamare",  label: "Richiamare",     color: "#39d0d8", bg: "#0a2a2c" },
  { id: "monitorare",  label: "Da monitorare",  color: "#ffa657", bg: "#2d1a00" },
  { id: "denunciare",  label: "Da denunciare",  color: "#d2a8ff", bg: "#1e0a3c" },
];

const receivedLog = [];

app.use("/api/receive", rateLimit({ windowMs: 60000, max: 30, message: { error: "Troppi invii." } }));
app.use(express.json({ limit: "20mb" }));

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Api-Key, X-Signature, X-Timestamp");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, PATCH, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(200);
  next();
});

function verifyRequest(req, res, next) {
  const apiKey    = req.headers["x-api-key"];
  const signature = req.headers["x-signature"];
  const timestamp = req.headers["x-timestamp"];
  if (!apiKey || !DESTINATIONS[apiKey])
    return res.status(401).json({ error: "API Key non valida" });
  const now = Date.now();
  const ts  = parseInt(timestamp || "0", 10);
  if (Math.abs(now - ts) > 5 * 60 * 1000)
    return res.status(401).json({ error: "Richiesta scaduta" });
  const body = JSON.stringify(req.body);
  const expected = crypto.createHmac("sha256", apiKey).update(timestamp + body).digest("hex");
  if (signature !== expected)
    return res.status(401).json({ error: "Firma non valida" });
  req.destination = DESTINATIONS[apiKey];
  next();
}

app.post("/api/receive", verifyRequest, async (req, res) => {
  const { type, file_name, thumbnail, notes, category,
          gps_lat, gps_lng, operator_name, operator_email, send_notes, sent_at, email_template } = req.body;
  const entry = {
    id: crypto.randomUUID(),
    receivedAt: new Date().toISOString(),
    destination: req.destination.name,
    dept: req.destination.dept,
    type, file_name: file_name || "", thumbnail: thumbnail || null,
    notes: notes || "", category: category || "",
    gps_lat: gps_lat || null, gps_lng: gps_lng || null,
    operator_name: operator_name || "", operator_email: operator_email || "",
    send_notes: send_notes || "", sent_at: sent_at || new Date().toISOString(),
    tags: [],
  };
  receivedLog.unshift(entry);
  if (receivedLog.length > 500) receivedLog.pop();
  console.log("Ricevuto: " + type + " da " + operator_name + " > " + req.destination.name);

  // Invio email automatico se configurato
  const destEmail = req.destination.email;
  if (destEmail && email_template) {
    try {
      // Sostituzione placeholder
      const placeholders = {
        '[CATEGORIA]': entry.category,
        '[DATA]': new Date(entry.sent_at).toLocaleString('it-IT'),
        '[POSIZIONE]': entry.gps_lat && entry.gps_lng ? `${entry.gps_lat}, ${entry.gps_lng}` : '—',
        '[N_FILES]': entry.file_name ? 1 : 0,
        '[OPERATORE]': entry.operator_name,
      };
      let emailBody = email_template;
      for (const [ph, val] of Object.entries(placeholders)) {
        emailBody = emailBody.replaceAll(ph, val);
      }

      // Config nodemailer (Brevo SMTP)
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587', 10),
        secure: false,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: destEmail,
        subject: `Nuova segnalazione [${entry.category}] - ${entry.destination}`,
        text: emailBody,
        html: `<pre style="font-family:inherit;font-size:15px">${emailBody}</pre>`
      });
      console.log("Email inviata a " + destEmail);
    } catch (err) {
      console.error("Errore invio email:", err);
    }
  }

  res.json({ ok: true, id: entry.id, message: "Segnalazione ricevuta" });
});

app.get("/api/log", (req, res) => {
  const key = req.headers["x-api-key"];
  if (!key || !DESTINATIONS[key]) return res.status(401).json({ error: "Non autorizzato" });
  const dest = DESTINATIONS[key].name;
  res.json(receivedLog.filter(e => e.destination === dest));
});

app.patch("/api/entry/:id/status", (req, res) => {
  const key = req.query.key;
  if (!key || !DESTINATIONS[key]) return res.status(401).json({ error: "Non autorizzato" });
  const destName = DESTINATIONS[key].name;
  const entry = receivedLog.find(e => e.id === req.params.id && e.destination === destName);
  if (!entry) return res.status(404).json({ error: "Non trovata" });
  const validIds = STATUS_TAGS.map(t => t.id);
  entry.tags = Array.isArray(req.body.tags) ? req.body.tags.filter(t => validIds.includes(t)) : [];
  res.json({ ok: true, tags: entry.tags });
});

app.get("/health", (req, res) => res.json({ status: "ok", service: "ekowatch-receiver" }));

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pillsHtml(tags) {
  if (!tags || !tags.length) return "<span style='color:#444;font-size:11px'>—</span>";
  return tags.map(tid => {
    const t = STATUS_TAGS.find(s => s.id === tid);
    if (!t) return "";
    return "<span style='background:" + t.bg + ";color:" + t.color + ";border:1px solid " + t.color + ";border-radius:20px;padding:1px 8px;font-size:10px;font-weight:600;white-space:nowrap;display:inline-block'>" + esc(t.label) + "</span>";
  }).join(" ");
}

function tagBtnsHtml(eid, tags) {
  return STATUS_TAGS.map(t => {
    const on = tags && tags.includes(t.id);
    const s = on
      ? "background:" + t.bg + ";color:" + t.color + ";border:1.5px solid " + t.color + ";font-weight:700"
      : "background:#161B22;color:#555;border:1.5px solid #30363D";
    return "<button class='tbtn" + (on ? " on" : "") + "' data-tag='" + t.id + "' data-eid='" + eid + "' onclick='onTag(this)' style='" + s + ";border-radius:20px;padding:5px 13px;font-size:11px;cursor:pointer;transition:all .15s'>" + esc(t.label) + "</button>";
  }).join("");
}

function buildDashboard(title, entries, subtitle, dashKey) {
  const TI = { Picture: "🖼️", Video: "🎬", Audio: "🎙️" };
  const canEdit = !!dashKey;

  const rows = entries.map(e => {
    const gpsStr = e.gps_lat ? (+e.gps_lat).toFixed(4) + ", " + (+e.gps_lng).toFixed(4) : null;
    const gpsCell = gpsStr
      ? "<span onclick='event.stopPropagation()'><a href='https://maps.google.com/?q=" + e.gps_lat + "," + e.gps_lng + "' target='_blank' style='color:#00E676;font-size:11px'>" + gpsStr + "</a></span>"
      : "—";
    const thumbCell = e.thumbnail
      ? "<img src='" + e.thumbnail + "' onclick='event.stopPropagation();lightbox(this.src)' style='width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid #30363D;cursor:zoom-in'>"
      : "<span style='font-size:22px'>" + (TI[e.type] || "?") + "</span>";

    const mediaBlock = e.thumbnail
      ? "<div style='text-align:center'><img src='" + e.thumbnail + "' onclick='lightbox(this.src)' style='max-width:100%;max-height:260px;border-radius:8px;border:1px solid #30363D;object-fit:contain;cursor:zoom-in' title='Clicca per ingrandire'></div>"
      : "<div style='text-align:center;padding:32px 0;color:#444;font-size:52px'>" + (TI[e.type] || "?") + "<br><span style='font-size:12px;color:#555;display:block;margin-top:8px'>" + esc(e.file_name) + "</span></div>";

    const fields = [
      ["Tipo",       (TI[e.type] || "") + " " + esc(e.type)],
      ["Categoria",  "<span style='background:#1a3a1a;color:#00E676;border-radius:20px;padding:2px 9px;font-size:11px'>" + (esc(e.category) || "—") + "</span>"],
      ["Operatore",  esc(e.operator_name) || "—"],
      ["Email",      esc(e.operator_email) || "—"],
      ["Note",       "<span style='white-space:pre-wrap'>" + (esc(e.notes) || "—") + "</span>"],
      ["Note invio", esc(e.send_notes) || "—"],
      ["GPS",        gpsStr ? "<a href='https://maps.google.com/?q=" + e.gps_lat + "," + e.gps_lng + "' target='_blank' style='color:#00E676'>" + gpsStr + "</a>" : "—"],
      ["Inviato",    new Date(e.sent_at).toLocaleString("it-IT")],
      ["Ricevuto",   new Date(e.receivedAt).toLocaleString("it-IT")],
    ];
    const infoTable = fields.map(([k, v]) =>
      "<tr><td style='color:#8B949E;padding:4px 12px 4px 0;font-size:11px;white-space:nowrap;vertical-align:top'>" + k + "</td><td style='padding:4px 0;font-size:12px'>" + v + "</td></tr>"
    ).join("");

    const tagsSection = canEdit
      ? "<div style='margin-top:14px'><div style='font-size:10px;color:#8B949E;margin-bottom:7px;font-weight:700;letter-spacing:.8px'>QUALIFICAZIONE</div><div id='tbx-" + e.id + "' style='display:flex;flex-wrap:wrap;gap:6px'>" + tagBtnsHtml(e.id, e.tags) + "</div></div>"
      : e.tags && e.tags.length ? "<div style='margin-top:12px'>" + pillsHtml(e.tags) + "</div>" : "";

    const drow = "<tr id='d-" + e.id + "' class='drow' style='display:none'><td colspan='8' style='padding:0'>"
      + "<div style='display:grid;grid-template-columns:1fr 1.6fr;border-bottom:2px solid #21262D'>"
      + "<div style='padding:20px 16px 20px 24px;border-right:1px solid #21262D'>" + mediaBlock + "</div>"
      + "<div style='padding:20px 24px'><table>" + infoTable + "</table>" + tagsSection + "</div>"
      + "</div></td></tr>";

    const srow = "<tr class='erow' data-id='" + e.id + "' onclick='toggleRow(this)'>"
      + "<td style='white-space:nowrap'>" + new Date(e.receivedAt).toLocaleString("it-IT") + "</td>"
      + "<td>" + (TI[e.type] || "") + " <b>" + esc(e.type) + "</b></td>"
      + "<td><span style='background:#1a3a1a;color:#00E676;border-radius:20px;padding:2px 9px;font-size:11px'>" + (esc(e.category) || "—") + "</span></td>"
      + "<td>" + esc(e.operator_name) + "</td>"
      + "<td id='pills-" + e.id + "'>" + pillsHtml(e.tags) + "</td>"
      + "<td>" + gpsCell + "</td>"
      + "<td>" + thumbCell + "</td>"
      + "<td style='color:#555;font-size:11px;text-align:center'>▼</td></tr>";

    return srow + drow;
  }).join("");

  const stats = "<div class='stats'>"
    + "<div class='stat'><div class='stat-n'>" + entries.length + "</div><div class='stat-l'>Totale</div></div>"
    + "<div class='stat'><div class='stat-n'>" + entries.filter(e => e.type === "Picture").length + "</div><div class='stat-l'>Foto</div></div>"
    + "<div class='stat'><div class='stat-n'>" + entries.filter(e => e.type === "Video").length + "</div><div class='stat-l'>Video</div></div>"
    + "<div class='stat'><div class='stat-n'>" + entries.filter(e => e.type === "Audio").length + "</div><div class='stat-l'>Audio</div></div>"
    + "<div class='stat'><div class='stat-n' style='color:#f85149'>" + entries.filter(e => e.tags && e.tags.includes("urgente")).length + "</div><div class='stat-l'>Urgenti</div></div>"
    + "</div>";

  // Client-side JS — ${dashKey || ""} evaluated server-side at render time
  const js = `
var STAGS=${JSON.stringify(STATUS_TAGS)};
function toggleRow(tr){
  var id=tr.dataset.id,dr=document.getElementById('d-'+id),open=dr.style.display!=='none';
  document.querySelectorAll('.drow').forEach(function(r){r.style.display='none';});
  document.querySelectorAll('.erow.open').forEach(function(r){r.classList.remove('open');r.cells[r.cells.length-1].textContent='▼';});
  if(!open){dr.style.display='table-row';tr.classList.add('open');tr.cells[tr.cells.length-1].textContent='▲';}
}
function onTag(btn){
  var eid=btn.dataset.eid,dr=document.getElementById('d-'+eid);
  if(!dr) return;
  var active=Array.from(dr.querySelectorAll('.tbtn.on')).map(function(b){return b.dataset.tag;});
  var tag=btn.dataset.tag;
  var next=active.indexOf(tag)>=0?active.filter(function(t){return t!==tag;}):active.concat([tag]);
  fetch('/ekowatch-receiver/api/entry/'+eid+'/status?key=${dashKey || ""}',{
    method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({tags:next})
  }).then(function(r){return r.json();}).then(function(d){
    if(!d.ok) return;
    dr.querySelectorAll('.tbtn').forEach(function(b){
      var a=d.tags.indexOf(b.dataset.tag)>=0,t=STAGS.find(function(s){return s.id===b.dataset.tag;});
      if(!t) return;
      b.classList.toggle('on',a);
      b.style.background=a?t.bg:'#161B22';b.style.color=a?t.color:'#555';
      b.style.borderColor=a?t.color:'#30363D';b.style.fontWeight=a?'700':'400';
    });
    var pills=document.getElementById('pills-'+eid);
    if(pills) pills.innerHTML=d.tags.map(function(tid){
      var t=STAGS.find(function(s){return s.id===tid;});
      if(!t) return '';
      return '<span style="background:'+t.bg+';color:'+t.color+';border:1px solid '+t.color+';border-radius:20px;padding:1px 8px;font-size:10px;font-weight:600;white-space:nowrap;display:inline-block">'+t.label+'</span>';
    }).join(' ')||'<span style="color:#444;font-size:11px">—</span>';
  }).catch(function(e){console.error(e);});
}
function lightbox(src){
  var lb=document.createElement('div');
  lb.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;z-index:9999;cursor:zoom-out';
  lb.onclick=function(){document.body.removeChild(lb);};
  var img=document.createElement('img');
  img.src=src;img.style.cssText='max-width:96vw;max-height:96vh;border-radius:8px;box-shadow:0 0 60px rgba(0,221,118,.15)';
  lb.appendChild(img);document.body.appendChild(lb);
}`;

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
body{font-family:system-ui,sans-serif;background:#0D1117;color:#E6EDF3;margin:0}
.header{background:#161B22;border-bottom:1px solid #30363D;padding:14px 24px;display:flex;align-items:center}
.logo{font-size:20px;font-weight:800;color:#00E676;letter-spacing:1px}
.sub{font-size:12px;color:#8B949E;margin-top:2px}
.content{padding:24px}
.stats{display:flex;gap:14px;margin-bottom:24px;flex-wrap:wrap}
.stat{background:#161B22;border:1px solid #30363D;border-radius:10px;padding:12px 18px;min-width:100px}
.stat-n{font-size:26px;font-weight:800;color:#00E676}
.stat-l{font-size:11px;color:#8B949E;margin-top:2px}
.card{background:#161B22;border:1px solid #30363D;border-radius:10px;overflow:hidden}
table{width:100%;border-collapse:collapse;font-size:12px}
th{background:#0D1117;padding:10px 12px;text-align:left;color:#00E676;border-bottom:2px solid #30363D;white-space:nowrap}
td{padding:9px 12px;border-bottom:1px solid #21262D;vertical-align:middle}
.erow{cursor:pointer}.erow:hover>td{background:#1a2030}.erow.open>td{background:#161B22}
.drow>td{background:#0d1117!important}
.empty{text-align:center;padding:60px;color:#555}
</style></head><body>
<div class="header">
  <div><div class="logo">🌿 EKOWATCH</div><div class="sub">Portale Segnalazioni Ambientali</div></div>
  <div style="margin-left:auto;text-align:right">
    <div style="font-size:15px;font-weight:700">${esc(title)}</div>
    <div class="sub">${esc(subtitle)}</div>
  </div>
  <button onclick="location.reload()" style="margin-left:20px;background:#1a3a1a;color:#00E676;border:1px solid #00E676;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:12px">🔄 Aggiorna</button>
</div>
<div class="content">
  ${stats}
  <div class="card">
    <table><thead><tr>
      <th>Data/Ora</th><th>Tipo</th><th>Categoria</th><th>Operatore</th><th>Qualificazione</th><th>GPS</th><th>Anteprima</th><th></th>
    </tr></thead>
    <tbody>${rows || "<tr><td colspan='8' class='empty'>Nessuna segnalazione ricevuta</td></tr>"}</tbody>
    </table>
  </div>
</div>
<script>${js}</script>
</body></html>`;
}

// Dashboard admin
app.get("/", (req, res) => {
  res.send(buildDashboard("Dashboard Amministratore", receivedLog, "Tutte le destinazioni — " + receivedLog.length + " segnalazioni", null));
});

// Dashboard per-ente
app.get("/dashboard", (req, res) => {
  const key = req.query.key;
  if (!key || !DESTINATIONS[key])
    return res.status(401).send("<!DOCTYPE html><html><body style='background:#0D1117;color:#E6EDF3;font-family:sans-serif;padding:40px;text-align:center'><h2 style='color:#f85149'>⛔ Accesso non autorizzato</h2><p>API Key mancante o non valida.</p></body></html>");
  const dest = DESTINATIONS[key];
  const entries = receivedLog.filter(e => e.destination === dest.name);
  res.send(buildDashboard(dest.name, entries, dest.dept + " — " + entries.length + " segnalazioni", key));
});

app.listen(PORT, () => console.log("EkoWatch Receiver attivo su porta " + PORT));
  const typeIcon = { Picture: "🖼️", Video: "🎬", Audio: "🎙️" };
  const rows = entries.map(e => {
    const gpsLink = e.gps_lat
      ? `<a href="https://maps.google.com/?q=${e.gps_lat},${e.gps_lng}" target="_blank" style="color:#00E676">${(+e.gps_lat).toFixed(4)}, ${(+e.gps_lng).toFixed(4)}</a>`
      : "—";
    const thumb = e.thumbnail
      ? `<img src="${e.thumbnail}" style="width:56px;height:56px;object-fit:cover;border-radius:6px;border:1px solid #30363D">`
      : `<span style="color:#555">—</span>`;
    return `<tr>
      <td>${new Date(e.receivedAt).toLocaleString("it-IT")}</td>
      <td>${typeIcon[e.type] || ""} ${e.type || ""}</td>
      <td><span style="background:#1a3a1a;color:#00E676;padding:2px 8px;border-radius:20px;font-size:11px">${e.category || "—"}</span></td>
      <td>${e.operator_name || "—"}</td>
      <td style="max-width:180px;font-size:11px;color:#ccc">${e.notes || "—"}</td>
      <td>${gpsLink}</td>
      <td>${thumb}</td>
    </tr>`;
  }).join("");

  return `<!DOCTYPE html><html lang="it"><head><meta charset="UTF-8">
    <title>${title}</title>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
      *{box-sizing:border-box}
      body{font-family:system-ui,sans-serif;background:#0D1117;color:#E6EDF3;margin:0;padding:0}
      .header{background:#161B22;border-bottom:1px solid #30363D;padding:16px 24px;display:flex;align-items:center;gap:12px}
      .logo{font-size:22px;font-weight:800;color:#00E676;letter-spacing:1px}
      .subtitle{font-size:13px;color:#8B949E;margin-top:2px}
      .content{padding:24px}
      .stats{display:flex;gap:16px;margin-bottom:24px;flex-wrap:wrap}
      .stat{background:#161B22;border:1px solid #30363D;border-radius:10px;padding:14px 20px;min-width:120px}
      .stat-n{font-size:28px;font-weight:800;color:#00E676}
      .stat-l{font-size:11px;color:#8B949E;margin-top:2px}
      .card{background:#161B22;border:1px solid #30363D;border-radius:10px;overflow:hidden}
      table{width:100%;border-collapse:collapse;font-size:12px}
      th{background:#0D1117;padding:10px 12px;text-align:left;color:#00E676;border-bottom:2px solid #30363D;white-space:nowrap}
      td{padding:10px 12px;border-bottom:1px solid #21262D;vertical-align:middle}
      tr:hover td{background:#1c2128}
      .empty{text-align:center;padding:60px;color:#555}
    </style>
  </head><body>
    <div class="header">
      <div>
        <div class="logo">🌿 EKOWATCH</div>
        <div class="subtitle">Portale Segnalazioni Ambientali</div>
      </div>
      <div style="margin-left:auto;text-align:right">
        <div style="font-size:15px;font-weight:700">${title}</div>
        <div class="subtitle">${subtitle}</div>
      </div>
    </div>
    <div class="content">
      <div class="stats">
        <div class="stat"><div class="stat-n">${entries.length}</div><div class="stat-l">Segnalazioni</div></div>
        <div class="stat"><div class="stat-n">${entries.filter(e=>e.type==="Picture").length}</div><div class="stat-l">Foto</div></div>
        <div class="stat"><div class="stat-n">${entries.filter(e=>e.type==="Video").length}</div><div class="stat-l">Video</div></div>
        <div class="stat"><div class="stat-n">${entries.filter(e=>e.type==="Audio").length}</div><div class="stat-l">Audio</div></div>
      </div>
      <div class="card">
        <table><thead><tr>
          <th>Data/Ora</th><th>Tipo</th><th>Categoria</th><th>Operatore</th><th>Note</th><th>GPS</th><th>Anteprima</th>
        </tr></thead>
        <tbody>${rows || `<tr><td colspan=7 class="empty">Nessuna segnalazione ricevuta</td></tr>`}</tbody></table>
      </div>
    </div>
  </body></html>`;
}

// Dashboard admin (tutte le destinazioni)
app.get("/", (req, res) => {
  res.send(buildDashboard("Dashboard Amministratore", receivedLog, "Tutte le destinazioni — " + receivedLog.length + " segnalazioni"));
});

// Dashboard per-ente con API key come query param
app.get("/dashboard", (req, res) => {
  const key = req.query.key;
  if (!key || !DESTINATIONS[key])
    return res.status(401).send(`<!DOCTYPE html><html><body style="background:#0D1117;color:#fff;font-family:sans-serif;padding:40px"><h2 style="color:#f85149">Accesso non autorizzato</h2><p>API Key mancante o non valida.</p></body></html>`);
  const dest = DESTINATIONS[key];
  const entries = receivedLog.filter(e => e.destination === dest.name);
  res.send(buildDashboard(dest.name, entries, dest.dept + " — " + entries.length + " segnalazioni"));
});

app.listen(PORT, () => console.log("EkoWatch Receiver attivo su porta " + PORT));
