import { ESPLoader, Transport } from "./vendor/esptool-js/bundle.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const hex = (n) => "0x" + n.toString(16);

// Chip ID di header image ESP (byte 12-13)
const CHIP_IDS = { "ESP32": 0, "ESP32-S2": 2, "ESP32-C3": 5, "ESP32-S3": 9, "ESP32-C2": 12, "ESP32-C6": 13,
  "ESP32-H2": 16, "ESP32-P4": 18, "ESP32-C61": 20, "ESP32-C5": 23 };
const ID_NAMES = Object.fromEntries(Object.entries(CHIP_IDS).map(([k, v]) => [v, k]));

const state = {
  port: null,
  transport: null,
  loader: null,
  chip: null,          // nama chip, mis. "ESP32-C3"
  busy: false,
  files: [],           // {name, data: Uint8Array, offset}
  mon: { reader: null, open: false },
  log: "",
};

if (!("serial" in navigator)) $("nows").classList.remove("hide");

// ---------------- Console ----------------
function con(text, cls) {
  const box = $("con");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  const span = document.createElement("span");
  if (cls) span.className = cls;
  span.textContent = text;
  box.appendChild(span);
  state.log += text;
  while (box.childNodes.length > 4000) box.removeChild(box.firstChild);
  if (state.log.length > 400000) state.log = state.log.slice(-300000);
  if (atBottom) box.scrollTop = box.scrollHeight;
}
const sys = (t) => con(t + "\n", "sys");
const err = (t) => con(t + "\n", "err");
const ok = (t) => con(t + "\n", "ok");
const terminal = { clean() {}, writeLine: (d) => con(d + "\n"), write: (d) => con(d) };

$("btnClear").onclick = () => { $("con").innerHTML = ""; state.log = ""; };
$("btnSave").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([state.log], { type: "text/plain" }));
  a.download = "serial_log_" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".txt";
  a.click();
};

// ---------------- UI state ----------------
function refreshButtons() {
  const connected = !!state.loader;
  $("btnConn").textContent = connected ? "Disconnect" : "Connect";
  $("btnConn").disabled = state.busy;
  $("btnFlash").disabled = !connected || state.busy || !state.files.length;
  $("btnErase").disabled = !connected || state.busy;
  $("btnReset").disabled = !connected || state.busy;
  $("btnMon").textContent = state.mon.open ? "Tutup serial monitor" : "Buka serial monitor";
  $("btnMon").disabled = state.busy;
  $("btnMonReset").disabled = !state.mon.open;
  $("sendTxt").disabled = $("btnSend").disabled = !state.mon.open;
  checkFiles();
}

function setProgress(pct, text) {
  $("prog").style.width = Math.max(0, Math.min(100, pct)) + "%";
  if (text) $("progTxt").textContent = text;
}

// ---------------- Koneksi bootloader ----------------
async function pickPort() {
  return navigator.serial.requestPort();
}

async function connect() {
  if (state.mon.open) await closeMonitor();
  state.busy = true; refreshButtons();
  try {
    if (!state.port) state.port = await pickPort();
    state.transport = new Transport(state.port, true);
    state.loader = new ESPLoader({ transport: state.transport, baudrate: parseInt($("baud").value), terminal, debugLogging: false });
    sys("--- menghubungkan ke bootloader ---");
    const desc = await state.loader.main();
    state.chip = state.loader.chip.CHIP_NAME;
    $("iChip").textContent = desc || state.chip;
    try { $("iFeat").textContent = (await state.loader.chip.getChipFeatures(state.loader)).join(", "); } catch { $("iFeat").textContent = "-"; }
    try { $("iMac").textContent = await state.loader.chip.readMac(state.loader); } catch { $("iMac").textContent = "-"; }
    try { $("iFlash").textContent = (await state.loader.detectFlashSize()) || "-"; } catch { $("iFlash").textContent = "-"; }
    $("chipInfo").classList.remove("hide");
    $("connHint").textContent = "Terhubung. Pilih firmware lalu Flash.";
    ok(`--- terhubung: ${state.chip} ---`);
    // tebak ulang offset bootloader sesuai chip
    state.files.forEach((f) => { if (f.auto) f.offset = guessOffset(f.name, f.data); });
    renderFiles();
  } catch (e) {
    err("Gagal connect: " + (e.message || e));
    err("Coba mode download: tahan BOOT, tekan RESET, lepas BOOT, lalu Connect lagi.");
    await cleanupLoader();
    state.port = null;
  }
  state.busy = false; refreshButtons();
}

async function cleanupLoader() {
  try { if (state.transport) await state.transport.disconnect(); } catch {}
  state.transport = null; state.loader = null;
}

async function disconnect(reset = true) {
  state.busy = true; refreshButtons();
  try { if (reset && state.loader) await state.loader.after("hard_reset"); } catch {}
  await cleanupLoader();
  $("chipInfo").classList.add("hide");
  $("connHint").textContent = "Terputus.";
  sys("--- terputus ---");
  state.busy = false; refreshButtons();
}

$("btnConn").onclick = () => (state.loader ? disconnect() : connect());

// ---------------- File & offset ----------------
function guessOffset(name, data) {
  const n = name.toLowerCase();
  const bootOff = state.chip === "ESP32" || state.chip === "ESP32-S2" ? 0x1000 : 0x0;
  const magicAt = (o) => data.length > o + 1 && data[o] === 0xaa && data[o + 1] === 0x50;
  if (magicAt(0x8000)) return 0x0;             // merged mulai dari 0x0
  if (magicAt(0x7000)) return 0x1000;          // merged ESP32/S2 mulai dari 0x1000
  if (data[0] === 0xaa && data[1] === 0x50) return 0x8000; // partition table
  if (/boot_app0/.test(n)) return 0xe000;
  if (/partition/.test(n)) return 0x8000;
  if (/bootloader/.test(n)) return bootOff;
  if (/merged|factory|full|flash_image|combined/.test(n)) return 0x0;
  const kind = imageKind(data);
  if (kind === "app") return state.chip === "ESP8266" ? 0x0 : 0x10000;   // aplikasi saja
  if (kind === "boot") return bootOff;
  if (data[0] === 0xe9 && data.length < 0x8000) return bootOff;    // image kecil = bootloader
  if (state.chip === "ESP8266") return 0x0;
  return 0x10000;                               // aplikasi
}

// Jenis image ESP: "app" (punya segmen di flash-mapped DROM/IROM) atau "boot" (bootloader, hanya RAM)
function imageKind(data) {
  if (data.length < 24 || data[0] !== 0xe9) return null;
  const u32 = (o) => (data[o] | (data[o + 1] << 8) | (data[o + 2] << 16) | (data[o + 3] << 24)) >>> 0;
  const n = data[1];
  let off = 24, app = false;
  for (let i = 0; i < n && off + 8 <= data.length; i++) {
    const load = u32(off), len = u32(off + 4);
    if ((load >= 0x3c000000 && load < 0x3e000000) || (load >= 0x42000000 && load < 0x44000000) ||
        (load >= 0x3f400000 && load < 0x3f800000) || (load >= 0x400c2000 && load < 0x40c00000 && load !== 0)) app = true;
    off += 8 + len;
  }
  return app ? "app" : "boot";
}
const bootOffset = () => (state.chip === "ESP32" || state.chip === "ESP32-S2" ? 0x1000 : 0x0);

function imageChip(data) {
  if (data.length < 16 || data[0] !== 0xe9) return null;
  return data[12] | (data[13] << 8);
}

async function addFiles(fileList) {
  const arr = Array.from(fileList);  // salin dulu: FileList ikut kosong saat input di-reset
  for (const f of arr) {
    if (!/\.bin$/i.test(f.name)) { err(`Lewati ${f.name}: bukan file .bin`); continue; }
    const data = new Uint8Array(await f.arrayBuffer());
    state.files.push({ name: f.name, data, offset: guessOffset(f.name, data), auto: true });
  }
  state.files.sort((a, b) => a.offset - b.offset);
  renderFiles();
}

function renderFiles() {
  const tb = $("flist");
  $("ftable").classList.toggle("hide", !state.files.length);
  tb.innerHTML = "";
  state.files.forEach((f, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${esc(f.name)}${f.src ? `<span class="pill ac">${esc(f.src)}</span>` : ""}</td>
      <td>${(f.data.length / 1024).toFixed(1)} KB</td>
      <td><input type="text" value="${hex(f.offset)}" spellcheck="false"></td>
      <td><button class="btn danger" style="padding:5px 10px">Hapus</button></td>`;
    const inp = tr.querySelector("input");
    inp.onchange = () => {
      const v = parseInt(inp.value, inp.value.trim().toLowerCase().startsWith("0x") ? 16 : 10);
      if (isNaN(v) || v < 0) { inp.value = hex(f.offset); return; }
      f.offset = v; f.auto = false; inp.value = hex(v); checkFiles();
    };
    tr.querySelector("button").onclick = () => { state.files.splice(i, 1); renderFiles(); };
    tb.appendChild(tr);
  });
  refreshButtons();
}

let fileErrors = 0;
function checkFiles() {
  const msgs = [];
  const errs = [];
  if (state.chip !== "ESP8266") {
    state.files.forEach((f) => {
      const kind = imageKind(f.data);
      const merged = f.data.length > 0x8001 && f.data[0x8000] === 0xaa && f.data[0x8001] === 0x50;
      if (kind === "app" && !merged && f.offset < 0x8000)
        errs.push(`${f.name} adalah file APLIKASI, tidak boleh di ${hex(f.offset)} (tempat bootloader). Taruh di 0x10000 bersama bootloader, partitions & boot_app0, atau pakai file factory/merged di 0x0. Kalau diteruskan, board akan restart terus.`);
    });
    const hasApp = state.files.some((f) => imageKind(f.data) === "app" || (f.data.length > 0x8001 && f.data[0x8000] === 0xaa));
    const hasBoot = state.files.some((f) => f.offset === bootOffset() && imageKind(f.data) === "boot") ||
                    state.files.some((f) => f.offset === 0 && f.data.length > 0x8001 && f.data[0x8000] === 0xaa);
    if (hasApp && !hasBoot && $("eraseAll").checked)
      msgs.push("\"Hapus seluruh flash\" dicentang tapi tidak ada bootloader di daftar file. Board tidak akan bisa boot. Pakai file factory/merged, atau tambahkan bootloader.bin, partitions.bin & boot_app0.bin.");
  }
  const fs = [...state.files].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < fs.length; i++) {
    if (fs[i - 1].offset + fs[i - 1].data.length > fs[i].offset)
      msgs.push(`File ${fs[i - 1].name} menimpa ${fs[i].name}. Cek offset-nya.`);
  }
  fs.forEach((f) => {
    if (f.offset % 0x1000) msgs.push(`Offset ${f.name} (${hex(f.offset)}) sebaiknya kelipatan 0x1000.`);
    const id = imageChip(f.data);
    if (state.chip && id !== null && ID_NAMES[id] && state.chip !== "ESP8266" && ID_NAMES[id] !== state.chip)
      msgs.push(`${f.name} dibuat untuk ${ID_NAMES[id]}, tapi board yang terhubung ${state.chip}.`);
  });
  fileErrors = errs.length;
  $("fileWarn").innerHTML = errs.map((m) => `<div class="alert warn"><b>Tidak bisa flash:</b> ${esc(m)}</div>`).join("") +
    msgs.map((m) => `<div class="alert warn">${esc(m)}</div>`).join("");
  $("btnFlash").disabled = $("btnFlash").disabled || fileErrors > 0;
}

const drop = $("drop");
drop.onclick = () => $("fileIn").click();
$("fileIn").onchange = (e) => { addFiles(e.target.files); e.target.value = ""; };
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $("tab-file").classList.toggle("hide", b.dataset.tab !== "file");
  $("tab-cat").classList.toggle("hide", b.dataset.tab !== "cat");
}));

// ---------------- Katalog ----------------
async function loadCatalog() {
  try {
    const cat = await (await fetch("catalog.json", { cache: "no-store" })).json();
    if (cat.built_at) $("built").textContent = "katalog diperbarui " + new Date(cat.built_at).toLocaleString("id-ID");
    const list = cat.devices.filter((d) => d.ok);
    $("catList").innerHTML = list.length ? "" : '<p class="hint">Belum ada firmware di katalog.</p>';
    list.forEach((d) => {
      const el = document.createElement("div");
      el.className = "item";
      el.innerHTML = `<div><b>${esc(d.name)}</b><span class="pill ac">${esc(d.chip)}</span><span class="pill">${esc(d.version)}</span>
        <div class="hint" style="margin-top:4px">${esc(d.description)}</div></div>
        <div class="row"><a class="btn sec" href="https://github.com/${esc(d.repo)}" target="_blank" rel="noopener">Source</a><button class="btn">Pakai</button></div>`;
      el.querySelector("button").onclick = async () => {
        const data = new Uint8Array(await (await fetch(d.download)).arrayBuffer());
        state.files = [{ name: d.asset, data, offset: d.offset || 0, auto: false, src: d.name }];
        renderFiles();
        document.querySelector('.tabs button[data-tab="file"]').click();
        sys(`--- firmware katalog dipilih: ${d.name} (${d.version}) ---`);
        if (d.after_flash) sys("Setelah flash: " + d.after_flash);
      };
      $("catList").appendChild(el);
    });
  } catch {
    $("catList").innerHTML = '<p class="hint">Katalog tidak tersedia.</p>';
  }
}
loadCatalog();

// ---------------- Flash / erase / reset ----------------
$("btnFlash").onclick = async () => {
  if (!state.loader || !state.files.length) return;
  checkFiles();
  if (fileErrors) { err("Flash dibatalkan: perbaiki offset file dulu (lihat peringatan merah)."); return; }
  state.busy = true; refreshButtons();
  const files = [...state.files].sort((a, b) => a.offset - b.offset);
  const total = files.reduce((s, f) => s + f.data.length, 0);
  const done = files.map(() => 0);
  const t0 = performance.now();
  try {
    if ($("eraseAll").checked) setProgress(0, "Menghapus seluruh flash...");
    sys(`--- flash ${files.length} file (${(total / 1024).toFixed(0)} KB) ---`);
    await state.loader.writeFlash({
      fileArray: files.map((f) => ({ data: f.data, address: f.offset })),
      flashMode: "keep", flashFreq: "keep", flashSize: "keep",
      eraseAll: $("eraseAll").checked, compress: true,
      reportProgress: (i, written, size) => {
        done[i] = files[i].data.length * (written / size);
        const pct = (done.reduce((a, b) => a + b, 0) / total) * 100;
        setProgress(pct, `Menulis ${files[i].name} di ${hex(files[i].offset)}... ${pct.toFixed(0)}%`);
      },
    });
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    setProgress(100, `Selesai dalam ${sec} detik. Board di-reset.`);
    ok(`--- flash selesai (${sec} s) ---`);
    await disconnect(true);
    sys("Klik \"Buka serial monitor\" untuk melihat output board.");
  } catch (e) {
    err("Flash gagal: " + (e.message || e));
    setProgress(0, "Flash gagal. Coba turunkan baud flash lalu Connect ulang.");
  }
  state.busy = false; refreshButtons();
};

$("btnErase").onclick = async () => {
  if (!confirmErase()) return;
  state.busy = true; refreshButtons();
  try {
    setProgress(30, "Menghapus seluruh flash (bisa 10-60 detik)...");
    sys("--- erase flash ---");
    await state.loader.eraseFlash();
    setProgress(100, "Flash sudah kosong.");
    ok("--- erase selesai ---");
  } catch (e) { err("Erase gagal: " + (e.message || e)); setProgress(0, "Erase gagal."); }
  state.busy = false; refreshButtons();
};
function confirmErase() {
  // dialog bawaan dihindari; pakai klik dua kali dalam 4 detik sebagai konfirmasi
  const b = $("btnErase");
  if (b.dataset.armed) { delete b.dataset.armed; b.textContent = "Erase flash saja"; return true; }
  b.dataset.armed = "1"; b.textContent = "Klik lagi untuk konfirmasi erase";
  setTimeout(() => { delete b.dataset.armed; b.textContent = "Erase flash saja"; }, 4000);
  return false;
}

$("btnReset").onclick = () => disconnect(true);
$("eraseAll").onchange = () => checkFiles();

// ---------------- Serial monitor ----------------
async function openMonitor() {
  if (state.loader) await disconnect(true);
  const baudRate = parseInt($("monBaud").value);
  try {
    if (!state.port) state.port = await pickPort();
    try { await state.port.open({ baudRate }); }
    catch (e) {
      if (/already open/i.test(e.message)) { /* tetap lanjut */ }
      else { state.port = await pickPort(); await state.port.open({ baudRate }); }
    }
    await state.port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => {});
    state.mon.open = true; refreshButtons();
    sys(`--- serial monitor ${baudRate} baud ---`);
    const decoder = new TextDecoder();
    while (state.mon.open && state.port.readable) {
      state.mon.reader = state.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await state.mon.reader.read();
          if (done) break;
          if (value) con(decoder.decode(value, { stream: true }));
        }
      } catch (e) {
        if (state.mon.open) err("--- koneksi serial terputus ---");
        break;
      } finally {
        try { state.mon.reader.releaseLock(); } catch {}
      }
    }
  } catch (e) {
    if (e.name !== "NotFoundError") err("Gagal membuka monitor: " + (e.message || e));
  }
  await closeMonitor(true);
}

async function closeMonitor(silent = false) {
  if (!state.mon.open && !state.mon.reader) return;
  state.mon.open = false;
  try { await state.mon.reader?.cancel(); } catch {}
  state.mon.reader = null;
  try { await state.port?.close(); } catch {}
  if (!silent) sys("--- serial monitor ditutup ---");
  refreshButtons();
}

$("btnMon").onclick = () => (state.mon.open ? closeMonitor() : openMonitor());
$("btnMonReset").onclick = async () => {
  try {
    await state.port.setSignals({ dataTerminalReady: false, requestToSend: true });
    await new Promise((r) => setTimeout(r, 120));
    await state.port.setSignals({ requestToSend: false });
    sys("--- reset ---");
  } catch (e) { err("Reset gagal: " + e.message); }
};
async function sendLine() {
  const txt = $("sendTxt").value;
  if (!txt || !state.port?.writable) return;
  const w = state.port.writable.getWriter();
  try { await w.write(new TextEncoder().encode(txt + $("eol").value.replace("\\r", "\r").replace("\\n", "\n"))); con("> " + txt + "\n", "sys"); $("sendTxt").value = ""; }
  catch (e) { err("Kirim gagal: " + e.message); }
  finally { w.releaseLock(); }
}
$("btnSend").onclick = sendLine;
$("sendTxt").addEventListener("keydown", (e) => { if (e.key === "Enter") sendLine(); });

navigator.serial?.addEventListener("disconnect", (e) => {
  if (e.target === state.port) {
    sys("--- perangkat dicabut / port berganti ---");
    state.mon.open = false;
    cleanupLoader().then(() => { state.port = null; $("chipInfo").classList.add("hide"); refreshButtons(); });
  }
});

refreshButtons();
