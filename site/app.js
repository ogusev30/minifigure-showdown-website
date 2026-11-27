// The Enchanted Chest: fotoğraf yükle, sırada bekle, sonucu al.

// Chibi'nin iki modeli var: ikisi de aynı fotoğrafı dönüştürür, ziyaretçi beğendiğini seçer.
const STYLES = [
  { ids: ["elif-g1-run01"], color: "#d9705a", name: "Lego", note: "minifigure" },
  { ids: ["elif-g2-run01", "elif-g2-run02"], color: "#e6b3a3", name: "Chibi", note: "two versions, you pick" },
  { ids: ["elif-g3-run01"], color: "#a9c4a0", name: "Rick and Morty", note: "cartoon" },
];
const SIZE = 768;
const POLL_MS = 4000;
const MAX_SIDE = 1500;
const JOB_KEY = "toyify-job";

const $ = (id) => document.getElementById(id);
const cards = ["form-card", "wait-card", "result-card", "fail-card"];
function show(id) { cards.forEach((c) => ($(c).hidden = c !== id)); }

let chosenStyle = null;
let photoFile = null;
let pollTimer = null;
let tickTimer = null;

// --- Stil kartları ---
for (const s of STYLES) {
  const b = document.createElement("button");
  b.className = "style";
  b.type = "button";
  b.setAttribute("aria-pressed", "false");
  b.innerHTML = `<span class="tag"><b><span class="swatch" style="--c:${s.color}"></span>${s.name}</b><small>${s.note}</small></span>`;
  b.onclick = () => {
    chosenStyle = s;
    document.querySelectorAll(".style").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    updateButton();
  };
  $("styles").appendChild(b);
}

// --- Fotoğraf seçimi ---
$("photo").onchange = () => {
  photoFile = $("photo").files[0] || null;
  if (photoFile) {
    $("preview").src = URL.createObjectURL(photoFile);
    $("preview").hidden = false;
    $("upload-label").classList.add("has-photo");
  }
  $("form-error").hidden = true;
  updateButton();
};

function updateButton() { $("go").disabled = !(photoFile && chosenStyle); }

// Telefondan gelen büyük fotoğrafı uzun kenarı 1500 piksel olacak şekilde küçült.
async function shrink(file) {
  try {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.9));
    return blob || file;
  } catch {
    return file; // küçültülemezse olduğu gibi gönder
  }
}

// --- Gönder ---
$("go").onclick = async () => {
  $("go").disabled = true;
  $("go").textContent = "Uploading…";
  $("form-error").hidden = true;
  try {
    const photo = await shrink(photoFile);
    const jobs = [];
    for (const model of chosenStyle.ids) {
      const form = new FormData();
      form.append("photo", photo, "photo.jpg");
      form.append("model", model);
      form.append("size", String(SIZE));
      const res = await fetch("/api/convert", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (res.status !== 202) {
        // İkinci Chibi sıraya giremezse ilkiyle devam et
        if (jobs.length) break;
        throw new Error(data.error_en || data.error || "Something went wrong. Please try again in a moment.");
      }
      jobs.push(data.job);
    }
    startJobs(jobs);
  } catch (e) {
    $("form-error").textContent = e.message;
    $("form-error").hidden = false;
  } finally {
    $("go").textContent = "Turn me into a toy";
    updateButton();
  }
};

// --- Bekleme ---
let jobs = [];     // [{ id, status, url, error, st }]
let etaAt = 0;     // tahmini bitiş zamanı (ms)
let etaTotal = 0;  // ilk tahmin, ilerleme çubuğu için

function startJobs(ids) {
  try { localStorage.setItem(JOB_KEY, ids.join(",")); } catch {}
  history.replaceState(null, "", "#job=" + ids.join(","));
  jobs = ids.map((id) => ({ id, status: "queued" }));
  etaTotal = 0;
  $("job-no").textContent = ids[0].slice(0, 6).toUpperCase();
  $("wait-title").textContent = "You're in the queue";
  $("wait-status").textContent = "Waiting…";
  show("wait-card");
  poll();
}

async function poll() {
  clearTimeout(pollTimer);
  let lost = false;
  for (const j of jobs) {
    if (j.status === "done" || j.status === "failed") continue;
    try {
      const res = await fetch("/api/jobs/" + encodeURIComponent(j.id));
      if (res.status === 404) { j.status = "failed"; j.error = "This image could not be found. Results are deleted after 24 hours."; continue; }
      const st = await res.json();
      j.status = st.status; j.st = st;
      if (st.status === "done") j.url = st.result || `/api/results/${j.id}.png`;
      if (st.status === "failed") j.error = st.error_en || st.error || "The conversion failed.";
    } catch {
      lost = true;
    }
  }
  if (jobs.every((j) => j.status === "done" || j.status === "failed")) return finished();
  if (lost) $("wait-status").textContent = "Connection lost, trying again…";
  else render();
  pollTimer = setTimeout(poll, POLL_MS);
}

function render() {
  const open = jobs.filter((j) => j.status !== "done" && j.status !== "failed");
  const ready = jobs.length - open.length;
  if (open.some((j) => j.status === "running")) {
    $("wait-title").textContent = "It's your turn";
    $("wait-status").textContent = jobs.length > 1
      ? `Making version ${ready + 1} of ${jobs.length}…`
      : "Your toy is being made right now…";
  } else {
    const p = Math.min(...open.map((j) => (j.st && j.st.position) || 1));
    $("wait-title").textContent = "You're in the queue";
    $("wait-status").textContent = p > 1 ? `You are number ${p} in the queue` : "You're next!";
  }
  // Son iş bittiğinde her şey bitmiş olur: en uzun tahmini kullan
  const etas = open.map((j) => j.st && j.st.eta_seconds).filter((x) => typeof x === "number");
  if (etas.length) {
    const eta = Math.max(...etas);
    etaAt = Date.now() + eta * 1000;
    if (!etaTotal || eta > etaTotal) etaTotal = eta;
  }
  tick();
  clearInterval(tickTimer);
  tickTimer = setInterval(tick, 1000);
}

// Sunucuya her saniye sormadan, geri sayımı sayfada yürüt.
function tick() {
  if (!etaTotal) { $("wait-eta").textContent = ""; return; }
  const left = Math.max(0, Math.round((etaAt - Date.now()) / 1000));
  $("wait-eta").textContent = left > 0 ? `Estimated time left: ${fmt(left)}` : "Almost done…";
  const pct = Math.min(97, 100 * (1 - left / etaTotal));
  $("bar-fill").style.width = pct + "%";
}

function fmt(s) {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

function stopTimers() { clearTimeout(pollTimer); clearInterval(tickTimer); }

// Tek sonuç: doğrudan göster. İki sonuç (Chibi): yan yana göster, ziyaretçi birini seçsin.
function finished() {
  stopTimers();
  const good = jobs.filter((j) => j.url);
  if (!good.length) return fail(jobs[0].error);
  const two = good.length > 1;
  $("result-title").textContent = two ? "Pick your favourite" : "Here's your toy self";
  $("pick-note").hidden = !two;
  $("download").hidden = two;
  const picks = $("picks");
  picks.className = two ? "picks two" : "picks";
  picks.innerHTML = "";
  good.forEach((j, n) => {
    const b = document.createElement(two ? "button" : "div");
    b.className = "pick";
    if (two) {
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.onclick = () => choose(b, j.url);
    }
    b.innerHTML = `<span class="frame"><span class="mat"><img alt="Your converted image${two ? ", version " + (n + 1) : ""}"></span></span>`
      + (two ? `<span class="pick-name">Version ${n + 1}</span>` : "");
    b.querySelector("img").src = j.url;
    picks.appendChild(b);
  });
  if (!two) $("download").href = good[0].url;
  show("result-card");
}

function choose(b, url) {
  document.querySelectorAll(".pick").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  $("download").href = url;
  $("download").hidden = false;
}

function fail(msg) {
  stopTimers();
  forgetJob();
  $("fail-text").textContent = msg;
  show("fail-card");
}

function forgetJob() {
  try { localStorage.removeItem(JOB_KEY); } catch {}
  history.replaceState(null, "", location.pathname);
}

function reset() {
  stopTimers();
  forgetJob();
  show("form-card");
}
$("again").onclick = reset;
$("retry").onclick = reset;

// --- Giriş: şatonun penceresinden odaya, odadan sandığın içine ---
// Giriş açıkken sayfa kaymaz: tekerlek, parmak ve ok tuşları yalnızca yakınlaşmayı ileri geri sürer.
// Sona gelince giriş kaybolur ve site açılır; en üstteyken geri kaydırınca giriş geri gelir.
const intro = (function () {
  const el = $("intro"), castle = $("castle"), film = $("film"), light = $("castle-light");
  const flash = $("flash"), glow = $("glow"), shade = $("shade"), name = $("intro-name"), hint = $("intro-hint"), bar = $("intro-bar");
  // fx: dar ekranda resmin hangi tarafı görünsün; ax, ay: yakınlaşılan nokta (pencere, sandık)
  const CASTLE = { img: castle, w: 2400, h: 1078, fx: 0.9, ax: 0.8886, ay: 0.6063, box: [0.69, 0.28, 1, 0.93] };
  const DISTANCE = 4200; // baştan sona kaç piksellik kaydırma

  // Odadaki video (Kling AI ile yapıldı): kareler tek tek resim olarak yüklenir,
  // kaydırdıkça sıradaki kare çizilir. Telefonda da her kareye anında atlanabilir.
  const FRAMES = 121, VW = 1280, VH = 720;
  const frames = new Array(FRAMES);
  const ctx = film.getContext("2d");
  let shown = -1;
  (function load() {
    let next = 0;
    const one = () => {
      if (next >= FRAMES) return;
      const i = next++, im = new Image();
      im.onload = () => { frames[i] = im; shown = -1; one(); };
      im.onerror = one;
      im.src = `video/f${String(i + 1).padStart(3, "0")}.webp`;
    };
    for (let n = 0; n < 6; n++) one();
  })();

  // Dar ekranda videonun hangi kısmı görünsün: önce prenses, sonra sandık ortada.
  function focusX(t) {
    return t < 0.25 ? 0.58 - 0.12 * smooth(t / 0.25) : 0.46 + 0.04 * smooth(clamp((t - 0.25) / 0.25));
  }

  function drawFilm(t) {
    const want = Math.round(t * (FRAMES - 1));
    let i = want;
    // Kare daha yüklenmediyse en yakın yüklenmiş kareyi göster
    for (let d = 0; d < FRAMES && !frames[i]; d++) {
      if (frames[want - d]) i = want - d; else if (frames[want + d]) i = want + d;
    }
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = innerWidth, H = innerHeight, cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (film.width !== cw || film.height !== ch) { film.width = cw; film.height = ch; shown = -1; }
    film.style.width = W + "px"; film.style.height = H + "px";
    if (!frames[i] || i === shown) return;
    ctx.clearRect(0, 0, cw, ch); // son karelerde sandığın içi şeffaf
    const k = Math.max(cw / VW, ch / VH), dw = VW * k, dh = VH * k;
    const x = Math.min(0, Math.max(cw - dw, cw / 2 - focusX(t) * dw));
    ctx.drawImage(frames[i], x, (ch - dh) / 2, dw, dh);
    shown = i;
  }
  const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const smooth = (x) => x * x * (3 - 2 * x);

  let target = 0, current = 0, active = true, over = !fine, auto = false, touchY = 0, raf = 0;
  $("intro-hint-text").textContent = fine ? "Hover over the castle and scroll" : "Scroll to enter the castle";
  document.documentElement.classList.add("locked");

  // Resim ekranı kaplasın (object-fit: cover gibi); yakınlaşılan noktayı ekranın ortasına çek.
  function place(L, scale, center) {
    const W = innerWidth, H = innerHeight;
    const k = Math.max(W / L.w, H / L.h), rw = L.w * k, rh = L.h * k;
    const left = (W - rw) * L.fx, top = (H - rh) / 2;
    const ox = L.ax * rw, oy = L.ay * rh;
    const s = L.img.style;
    s.width = rw + "px"; s.height = rh + "px"; s.left = left + "px"; s.top = top + "px";
    s.transformOrigin = `${ox}px ${oy}px`;
    s.transform = `translate(${(W / 2 - left - ox) * center}px, ${(H / 2 - top - oy) * center}px) scale(${scale})`;
    // yakınlaşılan noktanın ekrandaki yeri
    return { left, top, rw, rh, x: left + ox + (W / 2 - left - ox) * center, y: top + oy + (H / 2 - top - oy) * center };
  }

  function draw() {
    const p = current;
    // Şato: resim bulanıklaşmasın diye en fazla 5 kat yaklaş; pencereden taşan ışık geçişi örter.
    const a = clamp(p / 0.3);
    const c = place(CASTLE, Math.pow(5, a), smooth(a));
    light.style.left = c.left + CASTLE.ax * c.rw + "px";
    light.style.top = c.top + CASTLE.ay * c.rh + "px";
    el.style.setProperty("--light", (1 - clamp(p / 0.04)).toFixed(2));
    castle.style.visibility = p < 0.31 ? "visible" : "hidden";
    flash.style.opacity = Math.min(clamp((p - 0.16) / 0.14), 1 - clamp((p - 0.3) / 0.1)).toFixed(3);

    // Oda: pencereden girince video başlar; kaydırdıkça prensesin yanından geçip sandığın içine dalarız.
    film.style.visibility = p > 0.29 ? "visible" : "hidden";
    if (p > 0.29) drawFilm(clamp((p - 0.3) / 0.62));
    // Sandığın içi şeffaf: arkasında site değil, sıcak bir ışık var. Site ancak giriş bitince açılır.
    el.classList.toggle("lit", p > 0.8);
    // Sandığa yaklaşırken oda aydınlanır, sonra içinden sıcak bir ışık ekranı doldurur.
    const lit = clamp((p - 0.66) / 0.2);
    film.style.filter = lit ? `brightness(${(1 + 0.8 * smooth(lit)).toFixed(3)}) saturate(${(1 - 0.25 * lit).toFixed(3)})` : "";
    glow.style.opacity = smooth(clamp((p - 0.8) / 0.14)).toFixed(3);
    film.style.opacity = (1 - clamp((p - 0.95) / 0.05)).toFixed(3);
    name.style.opacity = (1 - clamp(p / 0.1)).toFixed(2);
    hint.style.opacity = target > 0.002 ? "0" : "1";
    bar.style.transform = `scaleX(${p.toFixed(4)})`;
  }

  function frame() {
    if (auto) target = Math.min(1, target + 0.005);
    current += (target - current) * 0.14;
    if (Math.abs(target - current) < 0.0005) current = target;
    draw();
    if (current >= 0.995 && target >= 1) return finish();
    raf = requestAnimationFrame(frame);
  }

  function push(d) {
    if (reduce && d > 0) return finish();
    target = clamp(target + d / DISTANCE);
    if (d < 0) auto = false;
  }

  function finish() {
    cancelAnimationFrame(raf);
    active = false; auto = false;
    el.classList.add("done");
    document.documentElement.classList.remove("locked");
    scrollTo(0, 0);
  }

  function reenter() {
    active = true;
    current = 1; target = 0.9; // geri kaydırınca sandıktan odaya geri çık
    el.classList.remove("done");
    document.documentElement.classList.add("locked");
    raf = requestAnimationFrame(frame);
  }

  // Masaüstünde yakınlaşma ancak fare şatonun üstündeyken başlar.
  function hitCastle(x, y) {
    const W = innerWidth, H = innerHeight;
    const k = Math.max(W / CASTLE.w, H / CASTLE.h), rw = CASTLE.w * k, rh = CASTLE.h * k;
    const fx = (x - (W - rw) * CASTLE.fx) / rw, fy = (y - (H - rh) / 2) / rh;
    const [x0, y0, x1, y1] = CASTLE.box;
    return fx >= x0 && fx <= x1 && fy >= y0 && fy <= y1;
  }
  el.addEventListener("mousemove", (e) => {
    over = current < 0.01 ? hitCastle(e.clientX, e.clientY) : true;
    el.classList.toggle("over", over && current < 0.01);
  });
  el.addEventListener("mouseleave", () => { if (current < 0.01) { over = false; el.classList.remove("over"); } });
  el.addEventListener("click", (e) => {
    if (e.target === $("skip")) return;
    if (over && target < 1) auto = true; // şatoya tıklayınca kendiliğinden içeri gir
  });
  $("skip").onclick = finish;

  addEventListener("wheel", (e) => {
    if (!active) {
      if (scrollY <= 0 && e.deltaY < 0) { e.preventDefault(); reenter(); }
      return;
    }
    e.preventDefault();
    if (target === 0 && e.deltaY > 0 && !over) return;
    push(e.deltaY);
  }, { passive: false });

  addEventListener("touchstart", (e) => { touchY = e.touches[0].clientY; }, { passive: true });
  addEventListener("touchmove", (e) => {
    const y = e.touches[0].clientY, d = touchY - y;
    touchY = y;
    if (!active) {
      if (scrollY <= 0 && d < -12) reenter();
      return;
    }
    e.preventDefault();
    push(d * 1.8);
  }, { passive: false });

  addEventListener("keydown", (e) => {
    const fwd = ["ArrowDown", "PageDown", " ", "Enter"].includes(e.key);
    const back = ["ArrowUp", "PageUp"].includes(e.key);
    if (!fwd && !back) return;
    if (!active) {
      if (back && scrollY <= 0) { e.preventDefault(); reenter(); }
      return;
    }
    if (e.target === $("skip") && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    push(fwd ? 260 : -260);
  });

  addEventListener("resize", () => { shown = -1; draw(); });
  for (const L of [CASTLE]) {
    const sync = () => { if (L.img.naturalWidth) { L.w = L.img.naturalWidth; L.h = L.img.naturalHeight; draw(); } };
    L.img.complete ? sync() : L.img.addEventListener("load", sync);
  }
  draw();
  raf = requestAnimationFrame(frame);
  return { finish };
})();

// --- Sayfa açılınca: yarım kalan bir iş var mı? ---
(function resume() {
  const fromHash = (location.hash.match(/job=([\w,-]+)/) || [])[1];
  let saved = null;
  try { saved = localStorage.getItem(JOB_KEY); } catch {}
  const job = fromHash || saved;
  if (job) {
    // Sonucuna dönen ziyaretçi şatodan tekrar geçmesin.
    intro.finish();
    startJobs(job.split(",").filter(Boolean).slice(0, 2));
  }
})();
