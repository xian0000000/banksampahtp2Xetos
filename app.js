// ============================================================================
// Resik For School — Admin Dashboard
// Firebase Realtime Database (REST via modular SDK) + rendering logic
// ============================================================================


import { ref, child, push } from "https://www.gstatic.com/firebasejs/10.4.0/firebase-database.js";
import {
  app1 as app, db1 as db, auth1 as auth,
  dualGet, dualUpdate, dualSet, dualRemove, signInSecondary, signOutSecondary,
} from "./db-dual.js";

import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.4.0/firebase-auth.js";


// Data grafik dashboard disimpan supaya tab Harian / 7 Hari / 30 Hari
// bisa berganti tanpa request Firebase ulang.
let dashboardChartState = { days: [], masuk: [], tarik: [], range: 30 };

// ============================================================================
// Auth — login admin pakai Google Sign-In, dibatasi ke email yang terdaftar
// di node RTDB `admin_emails` (diatur langsung dari Firebase console / RTDB,
// tanpa perlu ubah kode untuk nambah/hapus admin).
// ============================================================================

// Kunci RTDB tidak boleh mengandung '.', jadi '.' diganti ',' saat dipakai
// sebagai key. Rules di server melakukan replace yang sama.
function sanitizeEmailKey(email) {
  return email.trim().toLowerCase().replace(/\./g, ",");
}

const authShell = document.getElementById("authShell");
const appShell = document.getElementById("appShell");
const authGoogleBtn = document.getElementById("authGoogleBtn");
const authNote = document.getElementById("authNote");
const authCheckingBox = document.getElementById("authCheckingBox");

function showAuthScreen() {
  authShell.classList.remove("hidden");
  appShell.classList.add("hidden");
}

function showAppScreen() {
  authShell.classList.add("hidden");
  appShell.classList.remove("hidden");
}

function setAuthNote(msg) {
  authNote.textContent = msg || "";
}

async function isEmailAllowedAsAdmin(email) {
  const key = sanitizeEmailKey(email);
  const snap = await dualGet(`admin_emails/${key}`);
  return snap.exists() && snap.val() === true;
}

authGoogleBtn.addEventListener("click", async () => {
  authGoogleBtn.disabled = true;
  setAuthNote("");
  try {
    const provider = new GoogleAuthProvider();
    // Selalu tampilkan pilihan akun, supaya setelah logout admin bisa
    // masuk dengan akun Google yang berbeda.
    provider.setCustomParameters({ prompt: "select_account" });
    const popupResult = await signInWithPopup(auth, provider);
    await signInSecondary(popupResult);
    // Hasilnya ditangani di onAuthStateChanged di bawah.
  } catch (err) {
    console.error(err);
    if (err.code !== "auth/popup-closed-by-user") {
      setAuthNote(`Gagal login Google (${err.code || "unknown"}). Cek Google Sign-In/Firebase Auth.`);
    }
  } finally {
    authGoogleBtn.disabled = false;
  }
});

// --- Logout ---
document.getElementById("btnLogout")?.addEventListener("click", async () => {
  if (!confirm("Yakin ingin logout dari admin?")) return;
  const btn = document.getElementById("btnLogout");
  if (btn) btn.disabled = true;
  try {
    await signOut(auth);
    await signOutSecondary();
    // Muat ulang supaya semua data & state admin (cache, form, tab aktif)
    // bersih. Layar login ditampilkan oleh onAuthStateChanged.
    window.location.reload();
  } catch (err) {
    console.error(err);
    alert("Gagal logout. Cek koneksi internet lalu coba lagi.");
    if (btn) btn.disabled = false;
  }
});

// --- Gerbang utama: pantau status login & cek allowlist ---
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    showAuthScreen();
    authCheckingBox.classList.add("hidden");
    authGoogleBtn.classList.remove("hidden");
    return;
  }

  authGoogleBtn.classList.add("hidden");
  authCheckingBox.classList.remove("hidden");

  const allowed = await isEmailAllowedAsAdmin(user.email || "");
  if (!allowed) {
    await signOut(auth);
    await signOutSecondary();
    showAuthScreen();
    authCheckingBox.classList.add("hidden");
    authGoogleBtn.classList.remove("hidden");
    setAuthNote(
      `Akun ${user.email} belum diizinkan mengakses admin. Hubungi pengelola sistem.`,
    );
    return;
  }

  showAppScreen();
  loadDashboard().catch((err) => {
    console.error(err);
    const msg = `Gagal memuat data (${err.code || err.message || "unknown"}). Cek koneksi internet atau Firebase Realtime Database Rules.`;

    document.getElementById("lastTxList").innerHTML =
      `<p class="empty-note">${msg}</p>`;
    const sideError = document.getElementById("sideLastTxList");
    if (sideError) sideError.innerHTML = `<p class="empty-note">${msg}</p>`;

    // Tampilkan juga di area statistik utama supaya jelas kelihatan
    // dashboard-nya bukan "kosong" tapi memang gagal ambil data.
    ["statTotalNasabah", "statTotalKategori", "statTxHariIni"].forEach(
      (id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = "!";
      },
    );

    document.getElementById("donutLegend").innerHTML =
      `<p class="empty-note">${msg}</p>`;
  });
});

// ============================================================================
// Kategori
// ============================================================================

// `harga`      = harga BELI: yang dibayarkan ke nasabah saat setor.
// `harga_jual` = harga JUAL: yang diterima saat sampah dijual ke lapak/pengepul.
const DEFAULT_KATEGORI = [
  { nama: "Plastik", harga: 3000, harga_jual: 3000 },
  { nama: "Kertas", harga: 2000, harga_jual: 2000 },
  { nama: "Logam", harga: 5000, harga_jual: 5000 },
];

const DONUT_COLORS = [
  "#1E7A4C",
  "#12A883",
  "#E3A23B",
  "#3B5B9B",
  "#D65D4E",
  "#8B978F",
];

const KATEGORI_PILL_COLORS = [
  "#1E7A4C",
  "#B9791F",
  "#3B5B9B",
  "#0A7A6E",
  "#A14A9C",
  "#B04A3B",
];

function warnaKategori(nama) {
  const idx = cache.kategori.findIndex((k) => k.nama === nama);

  return KATEGORI_PILL_COLORS[
    (idx < 0 ? 0 : idx) % KATEGORI_PILL_COLORS.length
  ];
}

function hargaKategoriOf(nama) {
  return cache.kategori.find((k) => k.nama === nama)?.harga || 0;
}

// true kalau v angka yang sah, TERMASUK 0. Harga 0 itu valid (mis. sampah
// gratis) dan harus dibedakan dari data yang memang kosong/belum ada.
function hasNumber(v) {
  return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
}

// Harga per kg yang tersimpan di item transaksi (snapshot saat dicatat).
// Hanya kalau snapshot-nya tidak ada (data lama) baru pakai harga kategori
// sekarang, supaya riwayat berharga 0 tidak berubah ikut harga terbaru.
function hargaItemOf(item, kategori = item?.kategori) {
  return hasNumber(item?.harga_per_kg) ? Number(item.harga_per_kg) : hargaKategoriOf(kategori);
}

// Harga jual ke lapak. Kategori lama yang belum punya harga_jual dianggap
// sama dengan harga beli (laba 0) sampai admin mengisinya di menu Kategori.
function hargaJualKategoriOf(nama) {
  const k = cache.kategori.find((kat) => kat.nama === nama);
  if (!k) return 0;
  return hasNumber(k.harga_jual) ? Number(k.harga_jual) : Number(k.harga) || 0;
}

// Modal per kg = rata-rata tertimbang harga beli semua setoran kategori itu
// sampai tanggal penjualan. Dipakai untuk menghitung laba.
function avgModalPerKg(kategori, tanggalIso, flat = cache.flat, pemilahan = cache.pemilahan || []) {
  const batas = tanggalIso ? new Date(tanggalIso) : new Date();
  let kgTotal = 0;
  let rpTotal = 0;
  // Hasil pemilahan ikut sebagai "pembelian" dengan modal turunan dari
  // sampah sumbernya (disimpan di tiap item hasil saat pemilahan dicatat).
  pemilahan.forEach((p) => {
    if (!p.tanggal || new Date(p.tanggal) > batas) return;
    pemilahanHasil(p).forEach((item) => {
      if (item.kategori !== kategori) return;
      kgTotal += item.berat_kg;
      rpTotal += item.berat_kg * (Number(item.modal_per_kg) || 0);
    });
  });
  (flat || []).forEach((t) => {
    if (t.tipe !== "Setor" || !t.tanggal) return;
    if (new Date(t.tanggal) > batas) return;
    getSetorItems(t).forEach((item) => {
      if (item.kategori !== kategori) return;
      const kg = Number(item.berat_kg) || 0;
      const harga = hargaItemOf(item);
      kgTotal += kg;
      rpTotal += kg * harga;
    });
  });
  return kgTotal > 0 ? rpTotal / kgTotal : hargaKategoriOf(kategori);
}

const formatPct = (n) =>
  n == null || !Number.isFinite(n)
    ? "-"
    : `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;

// ============================================================================
// Helpers
// ============================================================================

const formatRp = (angka) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
  }).format(angka || 0);

const formatKg = (kg) =>
  `${(kg || 0).toLocaleString("id-ID", {
    maximumFractionDigits: 1,
  })} kg`;

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

// PIN transaksi 6 digit — sengaja disimpan apa adanya (bukan di-hash) di
// RTDB. Ini trade-off keamanan yang disengaja untuk kemudahan operasional
// bank sampah sekolah; jangan dipakai buat kasus yang butuh proteksi lebih
// ketat.
//
// PIN TIDAK PERNAH dibuat/diketahui admin lagi — nasabah wajib atur
// sendiri lewat aplikasi mobile (lihat SetupPinPage di lib/main.dart).
// Satu-satunya hal yang admin bisa lakukan dari sini adalah RESET (kosongkan
// lagi) kalau nasabah lupa PIN, supaya nasabah diminta atur PIN baru saat
// login berikutnya.
function isValidPin(pin) {
  return /^\d{6}$/.test(String(pin || ""));
}

// Escape karakter HTML spesial supaya string dari data (nama kategori,
// nama nasabah, dll.) aman disisipkan ke dalam template innerHTML.
function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

// ============================================================================
// Logo & kop PDF — dipakai SEMUA PDF yang diunduh dari admin
// ============================================================================

let pdfLogoDataUrl = null;

async function preloadPdfLogo() {
  try {
    const res = await fetch("logo.png?v=2");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    pdfLogoDataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    // Logo cuma hiasan kop — kalau gagal dimuat, PDF tetap harus jadi.
    console.warn("Logo untuk PDF gagal dimuat:", err);
  }
}
preloadPdfLogo();

// Gambar kop (logo + nama + judul + tanggal dibuat) dan kembalikan posisi y
// untuk konten berikutnya. Nilai kembaliannya sama dengan layout lama (43mm)
// jadi sisa isi PDF tidak bergeser.
function drawPdfHeader(doc, margin, title) {
  const logoSize = 24;
  let textX = margin;
  if (pdfLogoDataUrl) {
    try {
      doc.addImage(pdfLogoDataUrl, "PNG", margin, 10, logoSize, logoSize);
      textX = margin + logoSize + 4;
    } catch (err) {
      console.warn("Gagal menempel logo ke PDF:", err);
    }
  }

  let y = 18;
  doc.setTextColor(16, 36, 27);
  doc.setFontSize(18);
  doc.setFont(undefined, "bold");
  doc.text("Resik For School", textX, y);
  y += 8;
  doc.setFontSize(13);
  doc.text(title, textX, y);
  y += 7;
  doc.setFont(undefined, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(100, 112, 106);
  doc.text(`Dibuat: ${new Intl.DateTimeFormat("id-ID", { dateStyle: "long" }).format(new Date())}`, textX, y);
  y += 10;
  return y;
}

// ============================================================================
// Salin teks (dipakai buat tombol "Salin" di UID nasabah)
// ============================================================================

async function copyToClipboard(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {
    // Fallback untuk browser/konteks yang tidak dukung Clipboard API
    // (mis. dibuka lewat http biasa, bukan https).
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { document.execCommand("copy"); } catch (_) { /* diamkan */ }
    document.body.removeChild(ta);
  }

  if (btn) {
    const original = btn.textContent;
    btn.textContent = "Tersalin!";
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = original;
      btn.disabled = false;
    }, 1200);
  }
}

document.getElementById("btnCopyResultUid")?.addEventListener("click", (e) => {
  const uid = document.getElementById("nasabahResultUid")?.textContent.trim();
  if (uid) copyToClipboard(uid, e.currentTarget);
});

document.querySelectorAll("#dashboardRangeTabs button").forEach((button) => {
  button.addEventListener("click", () => setDashboardRange(button.dataset.range));
});

function last30Days() {
  const days = [];

  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push(d);
  }

  return days;
}


// ============================================================================
// Pagination — maksimal 10 baris per halaman, tombol Sebelumnya / Berikutnya
// ============================================================================

const PAGE_SIZE = 10;
const pagerState = {};

function ensurePager(id, el) {
  let pager = document.getElementById(`pager-${id}`);
  if (pager) return pager;
  pager = document.createElement("nav");
  pager.id = `pager-${id}`;
  pager.className = "pager";
  pager.setAttribute("aria-label", "Navigasi halaman");
  pager.hidden = true;
  (el.closest(".table-scroll") || el).insertAdjacentElement("afterend", pager);
  return pager;
}

// Render `rows` ke elemen #id (tbody atau div) per halaman.
//   rowHtml(row, indexGlobal) -> string HTML satu baris
//   footer   -> HTML tambahan di bawah baris (mis. baris total), tampil di tiap halaman
//   empty    -> HTML bila rows kosong
//   resetKey -> kalau berubah (mis. ganti periode/nasabah), balik ke halaman 1
function renderPaged(opts) {
  const { id, rows, rowHtml, empty = "", footer = "", resetKey = "" } = opts;
  const el = document.getElementById(id);
  if (!el) return;

  const st = (pagerState[id] ||= { page: 1, resetKey });
  if (st.resetKey !== resetKey) {
    st.page = 1;
    st.resetKey = resetKey;
  }
  st.opts = opts;

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  st.page = Math.min(Math.max(1, st.page), totalPages);

  const start = (st.page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(start, start + PAGE_SIZE);
  el.innerHTML = total
    ? pageRows.map((r, i) => rowHtml(r, start + i)).join("") + footer
    : empty;

  const pager = ensurePager(id, el);
  if (total <= PAGE_SIZE) {
    pager.hidden = true;
    pager.innerHTML = "";
    return;
  }

  const end = Math.min(start + PAGE_SIZE, total);
  pager.hidden = false;
  pager.innerHTML = `
    <span class="pager-info">Menampilkan ${start + 1}–${end} dari ${total}</span>
    <div class="pager-controls">
      <button type="button" class="pager-btn" data-pager-id="${id}" data-pager-go="prev" ${st.page <= 1 ? "disabled" : ""}>‹ Sebelumnya</button>
      <span class="pager-page">Halaman ${st.page} / ${totalPages}</span>
      <button type="button" class="pager-btn" data-pager-id="${id}" data-pager-go="next" ${st.page >= totalPages ? "disabled" : ""}>Berikutnya ›</button>
    </div>
  `;
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pager-go]");
  if (!btn || btn.disabled) return;
  const st = pagerState[btn.dataset.pagerId];
  if (!st?.opts) return;
  st.page += btn.dataset.pagerGo === "next" ? 1 : -1;
  renderPaged(st.opts);
});


// ============================================================================
// Data layer
// ============================================================================

async function fetchAllUsers() {
  try {
    const snap = await dualGet("users");
    return snap.exists() ? snap.val() : {};
  } catch (err) {
    console.error("Gagal membaca node 'users':", err);
    return {};
  }
}

async function fetchAllTransactions() {
  try {
    const snap = await dualGet("transactions");
    return snap.exists() ? snap.val() : {};
  } catch (err) {
    console.error("Gagal membaca node 'transactions':", err);
    return {};
  }
}

async function fetchAllWasteOut() {
  try {
    const snap = await dualGet("waste_out");
    return snap.exists() ? snap.val() : {};
  } catch (err) {
    // Node waste_out bisa belum punya permission di Firebase Rules.
    // Jangan biarkan kegagalan node opsional ini membuat seluruh dashboard kosong.
    console.warn("Pengeluaran sampah belum bisa dibaca:", err);
    return {};
  }
}

async function fetchBankWithdrawals() {
  try {
    const snap = await dualGet("bank_withdrawals");
    return snap.exists() ? snap.val() : {};
  } catch (err) {
    // Node bank_withdrawals bisa belum punya permission di Firebase Rules.
    console.warn("Penarikan dana bank sampah belum bisa dibaca:", err);
    return {};
  }
}

async function fetchKategori() {
  try {
    const snap = await dualGet("kategori");

    if (!snap.exists()) {
      const seeded = {};

      DEFAULT_KATEGORI.forEach((k) => {
        const newKey = push(ref(db, "kategori")).key;

        if (newKey) {
          seeded[newKey] = k;
        }
      });

      try {
        await dualUpdate(Object.fromEntries(
            Object.entries(seeded).map(([key, val]) => [
              `kategori/${key}`,
              val,
            ]),
          ),
        );
      } catch (err) {
        // Gagal menulis default kategori (mis. rules cuma izinkan read) —
        // tetap tampilkan kategori default di dashboard walau belum tersimpan.
        console.warn("Gagal menyimpan kategori default ke Firebase:", err);
      }

      return Object.entries(seeded).map(([key, val]) => ({
        key,
        ...val,
      }));
    }

    return Object.entries(snap.val()).map(([key, val]) => ({
      key,
      ...val,
    }));
  } catch (err) {
    // Node kategori gagal dibaca (mis. permission-denied di Firebase Rules).
    // Jangan biarkan ini membuat seluruh dashboard gagal render — pakai
    // kategori default sebagai fallback supaya UI tetap jalan.
    console.error("Gagal membaca node 'kategori':", err);
    return DEFAULT_KATEGORI.map((k, i) => ({ key: `local-${i}`, ...k }));
  }
}

// ============================================================================
// Flatten transaksi
// ============================================================================

function flattenTransactions(users, transactionsByUser, wasteOut = {}) {
  const flat = [];

  Object.entries(transactionsByUser || {}).forEach(([uid, txMap]) => {
    Object.entries(txMap || {}).forEach(([txId, tx]) => {
      flat.push({
        ...tx,
        uid,
        txId,
        nama: users[uid]?.nama || "Nasabah",
        kelas: users[uid]?.kelas || "-",
      });
    });
  });

  Object.entries(wasteOut || {}).forEach(([txId, tx]) => {
    flat.push({
      ...tx,
      uid: null,
      txId,
      isWasteOut: true,
      nama: tx.pengepul || tx.penerima || "Pengeluaran Sampah",
      kelas: "-",
    });
  });

  flat.sort(
    (a, b) => new Date(b.tanggal) - new Date(a.tanggal),
  );

  return flat;
}

// ============================================================================
// Helpers transaksi setor multi-kategori
// ============================================================================

function getSetorItems(tx) {
  if (tx?.tipe !== "Setor") return [];
  if (Array.isArray(tx.items) && tx.items.length) return tx.items;
  if (tx?.kategori) {
    return [{
      kategori: tx.kategori,
      berat_kg: Number(tx.berat_kg) || 0,
      harga_per_kg: hargaItemOf(tx, tx.kategori),
      total_rp: Number(tx.total_rp) || 0,
    }];
  }
  return [];
}

function totalBeratTx(tx) {
  return getSetorItems(tx).reduce((sum, item) => sum + (Number(item.berat_kg) || 0), 0);
}

function totalNilaiItems(items) {
  return items.reduce((sum, item) => sum + ((Number(item.berat_kg) || 0) * hargaItemOf(item)), 0);
}

function getWasteOutItems(tx) {
  if (!tx?.isWasteOut && tx?.tipe !== "Pengeluaran Sampah") return [];
  if (Array.isArray(tx.items) && tx.items.length) return tx.items;
  if (tx?.kategori) {
    return [{ kategori: tx.kategori, berat_kg: Number(tx.berat_kg) || 0 }];
  }
  return [];
}

function totalBeratWasteOut(tx) {
  return getWasteOutItems(tx).reduce((sum, item) => sum + (Number(item.berat_kg) || 0), 0);
}

// ============================================================================
// Rendering: donut chart
// ============================================================================

function renderStokDonut(flat) {
  const totals = {};

  // Semua setoran sepanjang waktu ditambahkan ke stok...
  flat
    .filter((t) => t.tipe === "Setor")
    .forEach((t) => {
      getSetorItems(t).forEach((item) => {
        const kategori = item.kategori || "Lainnya";
        const berat = Number(item.berat_kg) || 0;
        totals[kategori] = (totals[kategori] || 0) + berat;
      });
    });

  // ...lalu dikurangi semua sampah yang sudah dikeluarkan ke pengepul,
  // supaya angkanya benar-benar mencerminkan stok yang masih ada sekarang.
  flat
    .filter((t) => t.isWasteOut || t.tipe === "Pengeluaran Sampah")
    .forEach((t) => {
      getWasteOutItems(t).forEach((item) => {
        const kategori = item.kategori || "Lainnya";
        const berat = Number(item.berat_kg) || 0;
        totals[kategori] = (totals[kategori] || 0) - berat;
      });
    });

  // Pemilahan: kurangi kategori sumber, tambahkan kategori hasil pilahan.
  (cache.pemilahan || []).forEach((p) => {
    const sumber = p.sumber_kategori || "Lainnya";
    totals[sumber] = (totals[sumber] || 0) - (Number(p.sumber_kg) || 0);
    pemilahanHasil(p).forEach((item) => {
      totals[item.kategori] = (totals[item.kategori] || 0) + item.berat_kg;
    });
  });

  // Kategori yang stoknya sudah habis/negatif (dikeluarkan semua) tidak perlu
  // muncul di grafik.
  Object.keys(totals).forEach((kategori) => {
    if (totals[kategori] <= 0) delete totals[kategori];
  });

  const entries = Object.entries(totals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  // fraction tiap slice tetap dihitung dari total kg (bukan persentase
  // hardcoded) — cuma label yang ditampilkan diganti ke kg, bukan %.
  const totalKg = entries.reduce((sum, [, v]) => sum + v, 0);
  // Pembagi buat hitung persentase tiap slice — pakai fallback 1 supaya
  // nggak dibagi nol, TAPI jangan dipakai buat teks yang ditampilkan ke user.
  const totalKgForFraction = totalKg || 1;

  const size = 150;
  const stroke = 20;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;

  const segments = entries
    .map(([, value], i) => {
      const fraction = value / totalKgForFraction;
      const dash = fraction * circumference;

      // Irisan menyapu berurutan: mulai tepat saat irisan sebelumnya selesai
      // dan durasinya sebanding ukurannya, jadi terlihat satu putaran utuh.
      const SWEEP_S = 1.1;
      const startS = (offset / circumference) * SWEEP_S;
      const durS = Math.max(fraction * SWEEP_S, 0.05);

      const circle = `
        <circle
          class="donut-seg"
          cx="${size / 2}"
          cy="${size / 2}"
          r="${radius}"
          fill="none"
          stroke="${DONUT_COLORS[i % DONUT_COLORS.length]}"
          stroke-width="${stroke}"
          stroke-dasharray="${dash} ${circumference - dash}"
          stroke-dashoffset="${-offset}"
          stroke-linecap="butt"
          transform="rotate(-90 ${size / 2} ${size / 2})"
          style="--d:${dash.toFixed(3)};--rest:${(circumference - dash).toFixed(3)};--c:${circumference.toFixed(3)};animation-delay:${startS.toFixed(3)}s;animation-duration:${durS.toFixed(3)}s"
        />
      `;

      offset += dash;

      return circle;
    })
    .join("");

  // Sama seperti grafik garis: animasi hanya jika datanya berubah.
  const donutEl = document.getElementById("donutFigure");
  const donutSig = JSON.stringify(entries);
  const donutAnimate = donutEl.dataset.sig !== donutSig;
  donutEl.dataset.sig = donutSig;
  donutEl.classList.toggle("nofx", !donutAnimate);

  donutEl.innerHTML = `
    <svg
      width="${size}"
      height="${size}"
      viewBox="0 0 ${size} ${size}"
    >
      ${segments}
    </svg>

    <div class="donut-center">
      <strong>${formatKg(totalKg)}</strong>
      <span>Stok Saat Ini</span>
    </div>
  `;

  document.getElementById("donutLegend").innerHTML =
    entries
      .map(
        ([kategori, value], i) => `
          <div class="legend-item">
            <span
              class="legend-dot"
              style="background:${DONUT_COLORS[i % DONUT_COLORS.length]}"
            ></span>

            <span>${kategori}</span>

            <span>${formatKg(value)}</span>
          </div>
        `,
      )
      .join("") ||
    '<p class="empty-note">Belum ada stok sampah.</p>';
}

// ============================================================================
// Rendering: line chart
// ============================================================================

function smoothPath(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;

  let d = `M ${points[0].x.toFixed(2)},${points[0].y.toFixed(2)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(2)},${c1y.toFixed(2)} ${c2x.toFixed(2)},${c2y.toFixed(2)} ${p2.x.toFixed(2)},${p2.y.toFixed(2)}`;
  }
  return d;
}

function renderAccumulationChart(days, masukRp, tarikRp) {
  const svg = document.getElementById("lineChart");
  if (!svg) return;

  const w = 900;
  const h = 320;
  const padL = 58;
  const padR = 18;
  const padT = 24;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const rawMax = Math.max(1, ...masukRp, ...tarikRp);
  const maxVal = Math.ceil((rawMax * 1.18) / 10000) * 10000 || 10000;
  const stepX = plotW / Math.max(days.length - 1, 1);

  const makePoints = (values) => values.map((v, i) => ({
    x: padL + i * stepX,
    y: padT + plotH - (v / maxVal) * plotH,
    v,
  }));

  const masukPoints = makePoints(masukRp);
  const tarikPoints = makePoints(tarikRp);
  const baseY = padT + plotH;

  const gridSteps = [0, 0.25, 0.5, 0.75, 1];
  const gridLines = gridSteps.map((f) => {
    const y = padT + plotH * f;
    const label = formatRp(maxVal * (1 - f));
    return `
      <line x1="${padL}" y1="${y.toFixed(2)}" x2="${w - padR}" y2="${y.toFixed(2)}"
        stroke="#e7ebee" stroke-width="1" />
      <text x="4" y="${(y + 4).toFixed(2)}" font-size="10" fill="#9aa2a9">${label}</text>
    `;
  }).join("");

  const labelEvery = Math.max(1, Math.ceil(days.length / 7));
  const dayLabels = days.map((d, i) => {
    if (i % labelEvery !== 0 && i !== days.length - 1) return "";
    const x = padL + i * stepX;
    return `<text x="${x.toFixed(2)}" y="${h - 9}" text-anchor="middle" font-size="10" fill="#8c959d">${d.getDate()}/${d.getMonth() + 1}</text>`;
  }).join("");

  const masukPath = smoothPath(masukPoints);
  const tarikPath = smoothPath(tarikPoints);
  const masukArea = `${masukPath} L ${masukPoints.at(-1)?.x.toFixed(2) ?? padL},${baseY} L ${masukPoints[0]?.x.toFixed(2) ?? padL},${baseY} Z`;
  const tarikArea = `${tarikPath} L ${tarikPoints.at(-1)?.x.toFixed(2) ?? padL},${baseY} L ${tarikPoints[0]?.x.toFixed(2) ?? padL},${baseY} Z`;

  // Titik sorotan muncul tepat saat garis "sampai" di posisinya (delay
  // sebanding posisi x), titik terakhir ditambah cincin berdenyut.
  const highlightDots = (points, color) => points
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => i === 0 || i === points.length - 1 || i === Math.floor(points.length / 2))
    .map(({ p, i }) => {
      const delay = (0.15 + 1.5 * (i / Math.max(points.length - 1, 1))).toFixed(2);
      const ping = i === points.length - 1
        ? `<circle class="chart-ping" cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="4" fill="${color}" style="animation-delay:${(Number(delay) + 0.4).toFixed(2)}s"/>`
        : "";
      return `${ping}<circle class="chart-dot" cx="${p.x.toFixed(2)}" cy="${p.y.toFixed(2)}" r="4" fill="#fff" stroke="${color}" stroke-width="2" style="animation-delay:${delay}s"><title>${formatRp(p.v)}</title></circle>`;
    })
    .join("");

  const masukColor = "#df4b93";
  const tarikColor = "#8058b6";

  // Animasi hanya diputar kalau datanya berubah (ganti tab periode, data baru,
  // atau kembali ke Dashboard). Render ulang dengan data yang sama — misalnya
  // saat sinkronisasi server — tidak boleh membuat grafik "menggambar ulang".
  const sig = JSON.stringify([masukRp, tarikRp]);
  svg.classList.toggle("nofx", svg.dataset.sig === sig);
  svg.dataset.sig = sig;

  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.innerHTML = `
    <defs>
      <linearGradient id="dashPinkFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#df4b93" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="#df4b93" stop-opacity="0.01"/>
      </linearGradient>
      <linearGradient id="dashPurpleFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#8058b6" stop-opacity="0.18"/>
        <stop offset="100%" stop-color="#8058b6" stop-opacity="0.01"/>
      </linearGradient>
    </defs>
    ${gridLines}
    <path class="chart-area" d="${masukArea}" fill="url(#dashPinkFill)" stroke="none"/>
    <path class="chart-area chart-area--2" d="${tarikArea}" fill="url(#dashPurpleFill)" stroke="none"/>
    <path class="chart-line" pathLength="1" d="${masukPath}" fill="none" stroke="${masukColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="chart-line chart-line--2" pathLength="1" d="${tarikPath}" fill="none" stroke="${tarikColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    ${highlightDots(masukPoints, masukColor)}
    ${highlightDots(tarikPoints, tarikColor)}
    ${dayLabels}
  `;
}

function setDashboardRange(range) {
  const n = Number(range) || 30;
  dashboardChartState.range = n;
  const take = Math.min(n, dashboardChartState.days.length || n);
  const days = dashboardChartState.days.slice(-take);
  const masuk = dashboardChartState.masuk.slice(-take);
  const tarik = dashboardChartState.tarik.slice(-take);

  renderAccumulationChart(days, masuk, tarik);

  const label = document.getElementById("dashboardTxLabel");
  const total = document.getElementById("dashboardTxTotal");
  const tabs = document.querySelectorAll("#dashboardRangeTabs button");
  tabs.forEach((tab) => {
    const active = Number(tab.dataset.range) === n;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  const totalTx = dashboardChartState.flat
    ? dashboardChartState.flat.filter((t) => {
        const key = t.tanggal?.slice(0, 10);
        return days.some((d) => isoDate(d) === key);
      }).length
    : 0;

  if (total) total.textContent = totalTx.toLocaleString("id-ID");
  if (label) label.textContent = n === 1 ? "transaksi hari ini" : `transaksi dalam ${n} hari`;
}


function renderMiniBars(values) {
  const max = Math.max(1, ...values);

  document.getElementById("darkMiniBars").innerHTML =
    values
      .map(
        (v) =>
          `<i style="height:${Math.max(
            4,
            (v / max) * 38,
          )}px"></i>`,
      )
      .join("");
}

// ============================================================================
// Transaction rows
// ============================================================================

function txRowHtml(tx) {
  const isSetor = tx.tipe === "Setor";
  const isWasteOut = tx.isWasteOut || tx.tipe === "Pengeluaran Sampah";

  const setorItems = isSetor ? getSetorItems(tx) : [];
  const totalKg = isSetor ? totalBeratTx(tx) : isWasteOut ? totalBeratWasteOut(tx) : 0;
  const title = isSetor
    ? `Setor ${setorItems.length} kategori · ${totalKg.toLocaleString("id-ID", { maximumFractionDigits: 1 })} Kg`
    : isWasteOut
      ? `Pengeluaran Sampah · ${totalKg.toLocaleString("id-ID", { maximumFractionDigits: 1 })} Kg`
      : "Penarikan Saldo";

  const date = tx.tanggal
    ? new Date(tx.tanggal)
    : null;

  const dateStr = date
    ? `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
    : "-";

  const icon = isSetor
    ? `
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M12 5v14M5 12l7 7 7-7"/>
      </svg>
    `
    : `
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M12 19V5M5 12l7-7 7 7"/>
      </svg>
    `;

  return `
    <div class="tx-row">
      <div class="tx-icon ${isSetor ? "is-in" : "is-out"}">
        ${icon}
      </div>

      <div class="tx-body">
        <p class="tx-title">${title}</p>

        <p class="tx-sub">
          ${tx.nama} · ${dateStr}
        </p>
      </div>

      <span class="tx-amount ${isSetor ? "is-in" : "is-out"}">
        ${isSetor ? "+" : isWasteOut ? "" : "-"} ${isWasteOut ? formatKg(totalKg) : formatRp(tx.total_rp)}
      </span>
    </div>
  `;
}

// ============================================================================
// Cache
// ============================================================================

let cache = {
  users: {},
  transactions: {},
  flat: [],
  kategori: [],
  pengumuman: [],
  bankWithdrawals: {},
  pemilahan: [],
};

// Pemilahan (gabrukan -> beberapa kategori) disimpan di node `waste_out`
// yang sudah ada dengan tipe "Pemilahan", jadi tidak perlu mengubah Firebase
// Rules dan otomatis ikut sinkronisasi Server 2. Di sini dipisahkan dari
// pengeluaran asli: pemilahan hanya memindahkan stok antar kategori, bukan
// penjualan dan bukan transaksi nasabah, jadi TIDAK boleh masuk `flat`
// (laporan lain menganggap apa pun selain Setor/Pengeluaran sebagai "Tarik").
function splitPemilahan(wasteOutNode) {
  const wasteOut = {};
  const pemilahan = [];
  Object.entries(wasteOutNode || {}).forEach(([txId, tx]) => {
    if (tx?.tipe === "Pemilahan") pemilahan.push({ ...tx, txId, isPemilahan: true });
    else wasteOut[txId] = tx;
  });
  pemilahan.sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
  return { wasteOut, pemilahan };
}

// Item hasil pilahan sebagai array (Firebase kadang mengubah array jadi objek).
function pemilahanHasil(tx) {
  const h = tx?.hasil;
  return (Array.isArray(h) ? h : h ? Object.values(h) : []).map((i) => ({
    ...i,
    kategori: i.kategori || "Lainnya",
    berat_kg: Number(i.berat_kg) || 0,
  }));
}

async function fetchPengumuman() {
  try {
    const snap = await dualGet("pengumuman");
    if (!snap.exists()) return [];
    return Object.entries(snap.val())
      .map(([key, val]) => ({ key, ...val }))
      .sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  } catch (err) {
    console.error("Gagal membaca node 'pengumuman':", err);
    return [];
  }
}

// ============================================================================
// Dashboard
// ============================================================================

async function loadDashboard() {
  const [
    users,
    transactionsByUser,
    kategori,
    wasteOutNode,
    pengumuman,
    bankWithdrawals,
  ] = await Promise.all([
    fetchAllUsers(),
    fetchAllTransactions(),
    fetchKategori(),
    fetchAllWasteOut(),
    fetchPengumuman(),
    fetchBankWithdrawals(),
  ]);

  const { wasteOut, pemilahan } = splitPemilahan(wasteOutNode);

  const flat = flattenTransactions(
    users,
    transactionsByUser,
    wasteOut,
  );

  cache = {
    users,
    transactions: transactionsByUser,
    wasteOut,
    flat,
    kategori,
    pengumuman,
    bankWithdrawals,
    pemilahan,
  };

  populateKategoriSelect();
  initMonthlyReport();

  const days = last30Days();
  const dayKeys = days.map(isoDate);
  const todayKey = isoDate(new Date());

  const days30 = last30Days();
  const dayKeys30 = days30.map(isoDate);

  // Arus uang 30 hari: dua garis — uang masuk dari setor dan uang keluar dari tarik.
  const masukRp30 = dayKeys30.map((key) =>
    flat
      .filter((t) => t.tanggal?.slice(0, 10) === key && t.tipe === "Setor")
      .reduce((sum, t) => sum + (Number(t.total_rp) || 0), 0),
  );

  const tarikRp30 = dayKeys30.map((key) =>
    flat
      .filter((t) => t.tanggal?.slice(0, 10) === key && t.tipe === "Tarik")
      .reduce((sum, t) => sum + (Number(t.total_rp) || 0), 0),
  );

  const setorCounts = dayKeys.map(
    (key) =>
      flat.filter(
        (t) =>
          t.tanggal?.slice(0, 10) === key &&
          t.tipe === "Setor",
      ).length,
  );

  const txHariIni = flat.filter(
    (t) =>
      t.tanggal?.slice(0, 10) === todayKey,
  ).length;

  const last30 = flat.filter((t) =>
    dayKeys.includes(
      t.tanggal?.slice(0, 10),
    ),
  );

  const wasteInKg = last30
    .filter((t) => t.tipe === "Setor")
    .reduce(
      (sum, t) =>
        sum +
        totalBeratTx(t),
      0,
    );

  const saldoDitarik = last30
    .filter((t) => t.tipe === "Tarik")
    .reduce(
      (sum, t) =>
        sum + (t.total_rp || 0),
      0,
    );

  const saldoAktifTotal =
    Object.values(users).reduce(
      (sum, u) =>
        sum +
        (u.saldo_terakhir || 0),
      0,
    );

  // Stat row

  document.getElementById(
    "statTotalNasabah",
  ).textContent =
    Object.keys(users).length;

  document.getElementById(
    "statTotalKategori",
  ).textContent =
    cache.kategori.length;

  document.getElementById(
    "statTxHariIni",
  ).textContent =
    txHariIni;

  // Donut

  renderStokDonut(flat);

  // Dark panel

  document.getElementById(
    "darkTotalKategori",
  ).textContent =
    cache.kategori.length;

  document.getElementById(
    "darkWasteIn",
  ).textContent =
    formatKg(wasteInKg);

  document.getElementById(
    "darkWasteOut",
  ).textContent =
    formatRp(saldoDitarik);

  renderMiniBars(setorCounts);

  // Line chart — simpan 30 hari sekali, lalu tab hanya memotong data yang sudah ada.
  dashboardChartState = {
    days: days30,
    masuk: masukRp30,
    tarik: tarikRp30,
    flat,
    range: 30,
  };
  setDashboardRange(30);

  // Balance

  document.getElementById(
    "balanceValue",
  ).textContent =
    formatRp(saldoAktifTotal);

  // Last transactions

  const lastTx = flat.slice(0, 6);

  const lastTxHtml = lastTx.map(txRowHtml).join("") ||
    '<p class="empty-note">Belum ada transaksi.</p>';

  document.getElementById("lastTxList").innerHTML = lastTxHtml;
  const sideLastTx = document.getElementById("sideLastTxList");
  if (sideLastTx) sideLastTx.innerHTML = lastTxHtml;

  // Dashboard reference layout uses the same live Firebase data, only with
  // a different presentation. No transaction logic is duplicated here.
  const dashboardTxTotal = document.getElementById("dashboardTxTotal");
  if (dashboardTxTotal) dashboardTxTotal.textContent = last30.length.toLocaleString("id-ID");

  const metricNasabah = document.getElementById("metricNasabah");
  const metricSaldo = document.getElementById("metricSaldo");
  const metricWasteIn = document.getElementById("metricWasteIn");
  const metricWasteOut = document.getElementById("metricWasteOut");
  if (metricNasabah) metricNasabah.textContent = Object.keys(users).length.toLocaleString("id-ID");
  if (metricSaldo) metricSaldo.textContent = formatRp(saldoAktifTotal);
  if (metricWasteIn) metricWasteIn.textContent = formatKg(wasteInKg);

  const wasteOut30Kg = last30
    .filter((t) => t.isWasteOut || t.tipe === "Pengeluaran Sampah")
    .reduce((sum, t) => sum + totalBeratWasteOut(t), 0);
  if (metricWasteOut) metricWasteOut.textContent = formatKg(wasteOut30Kg);

  const todayEl = document.getElementById("dashboardToday");
  if (todayEl) {
    todayEl.textContent = new Intl.DateTimeFormat("id-ID", {
      day: "2-digit", month: "short", year: "numeric",
    }).format(new Date());
  }

  const activityEl = document.getElementById("dashboardActivityList");
  if (activityEl) activityEl.innerHTML = lastTx.map(txRowHtml).join("") || '<p class="empty-note">Belum ada aktivitas.</p>';

  const tableEl = document.getElementById("dashboardTxTable");
  if (tableEl) {
    tableEl.innerHTML = lastTx.slice(0, 6).map((tx) => {
      const isSetor = tx.tipe === "Setor";
      const isWasteOut = tx.isWasteOut || tx.tipe === "Pengeluaran Sampah";
      const d = tx.tanggal ? new Date(tx.tanggal) : null;
      const date = d && !Number.isNaN(d.getTime()) ? `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}` : "-";
      const jenis = isSetor ? "Setor" : isWasteOut ? "Keluar" : "Tarik";
      const nilai = isSetor ? `${formatKg(totalBeratTx(tx))} · ${formatRp(tx.total_rp)}` : isWasteOut ? formatKg(totalBeratWasteOut(tx)) : formatRp(tx.total_rp);
      return `<tr><td>${date}</td><td><strong>${tx.nama || "Nasabah"}</strong></td><td><span class="dash-type dash-type--${isSetor ? "in" : isWasteOut ? "waste" : "out"}">${jenis}</span></td><td>${nilai}</td></tr>`;
    }).join("") || '<tr><td colspan="4" class="resik-table-empty">Belum ada transaksi.</td></tr>';
  }

  return {
    users,
    flat,
    days,
    dayKeys,
    wasteInKg,
    saldoDitarik,
    saldoAktifTotal,
  };
}

// ============================================================================
// Nasabah
// ============================================================================

let selectedNasabahUid = null;

function showNasabahPreview(uid) {
  const user = cache.users?.[uid];
  if (!user) return;
  selectedNasabahUid = uid;

  document.querySelectorAll("#tableNasabah tr[data-user-uid]").forEach((row) => {
    row.classList.toggle("is-selected", row.dataset.userUid === uid);
  });

  const empty = document.getElementById("nasabahResultEmpty");
  const card = document.getElementById("nasabahResultCard");
  empty?.classList.add("hidden");
  card?.classList.remove("hidden");

  const nama = user.nama || "Nasabah";
  const tipe = user.tipe || "Siswa";
  const kelas = user.kelas && user.kelas !== "-" ? user.kelas : "-";
  const avatar = document.getElementById("nasabahResultAvatar");
  const nameEl = document.getElementById("nasabahResultNama");
  const typeClassEl = document.getElementById("nasabahResultTipeKelas");
  const emailEl = document.getElementById("nasabahResultEmail");
  const saldoEl = document.getElementById("nasabahResultSaldo");
  const uidEl = document.getElementById("nasabahResultUid");
  const pinEl = document.getElementById("nasabahResultPin");
  const qrBox = document.getElementById("nasabahResultQr");

  if (avatar) avatar.textContent = nama.trim().charAt(0).toUpperCase() || "N";
  if (nameEl) nameEl.textContent = nama;
  if (typeClassEl) typeClassEl.textContent = `${tipe} • ${kelas}`;
  if (emailEl) emailEl.textContent = user.email || "Belum dihubungkan";
  if (saldoEl) saldoEl.textContent = formatRp(user.saldo_terakhir || 0);
  if (uidEl) uidEl.textContent = uid;
  if (pinEl) pinEl.textContent = user.pin ? "Sudah diatur" : "Belum diatur";

  if (qrBox && typeof QRCode !== "undefined") {
    qrBox.innerHTML = "";
    new QRCode(qrBox, {
      text: uid,
      width: 132,
      height: 132,
      colorDark: "#10241B",
      colorLight: "#ffffff",
    });
  }
}

function renderNasabahTable(users) {
  const all = Object.entries(users || {});

  // Pencarian menyaring SELURUH data (bukan cuma baris di halaman aktif),
  // baru hasilnya dipaginasi. Cocok ke nama, tipe, kelas, email, dan UID.
  const q = (document.getElementById("nasabahSearch")?.value || "")
    .trim()
    .toLowerCase();
  const rows = q
    ? all.filter(([uid, u]) =>
        [u.nama, u.tipe, u.kelas, u.email, uid]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
      )
    : all;

  const countEl = document.getElementById("nasabahTableCount");
  if (countEl) {
    countEl.textContent = q
      ? `${rows.length} dari ${all.length} nasabah`
      : `${all.length} nasabah`;
  }

  renderPaged({
    id: "tableNasabah",
    rows,
    resetKey: q,
    rowHtml: ([uid, u]) => `
          <tr class="nasabah-row${uid === selectedNasabahUid ? " is-selected" : ""}" data-user-uid="${uid}" tabindex="0" role="button" aria-label="Pilih nasabah ${escapeHtml(u.nama || "Nasabah")}">
            <td>${u.nama || "-"}</td>

            <td>${u.tipe || "Siswa"}</td>

            <td>${u.kelas || "-"}</td>

            <td style="font-size:12px">
              ${u.email || '<span class="empty-note" style="margin:0">belum diisi</span>'}
            </td>

            <td
              style="
                font-family:var(--font-mono);
                font-size:11.5px;
                color:var(--color-muted)
              "
            >
              <div class="uid-cell">
                <span class="uid-text">${uid}</span>
                <button type="button" class="link-btn" data-copy-uid="${uid}" title="Salin UID">Salin</button>
              </div>
            </td>

            <td style="font-family:var(--font-mono);letter-spacing:2px">
              <div class="uid-cell">
                <span class="uid-text">${u.pin ? "Sudah diatur" : "Belum diatur"}</span>
                ${
                  u.pin
                    ? `<button type="button" class="link-btn" data-reset-pin="${uid}" title="Reset PIN — nasabah atur ulang lewat mobile">Reset</button>`
                    : ""
                }
              </div>
            </td>

            <td style="font-family:var(--font-mono)">
              ${formatRp(u.saldo_terakhir || 0)}
            </td>
            <td class="table-actions">
              <button class="link-btn" data-edit-user="${uid}">Edit</button>
              <button class="link-btn is-danger" data-delete-user="${uid}">Hapus</button>
            </td>
          </tr>
        `,
    empty: `
      <tr class="loading-row">
        <td colspan="8">
          ${q ? "Tidak ada nasabah yang cocok dengan pencarian." : "Belum ada nasabah terdaftar."}
        </td>
      </tr>
    `,
  });
}

document.getElementById("tableNasabah")?.addEventListener("click", (e) => {
  if (e.target.closest("button, a, input, select")) return;
  const row = e.target.closest("tr[data-user-uid]");
  if (row?.dataset.userUid) showNasabahPreview(row.dataset.userUid);
});

document.getElementById("tableNasabah")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  if (e.target.closest("button, a, input, select")) return;
  const row = e.target.closest("tr[data-user-uid]");
  if (!row?.dataset.userUid) return;
  e.preventDefault();
  showNasabahPreview(row.dataset.userUid);
});

async function resetPinNasabah(uid) {
  const user = cache.users?.[uid];
  if (!user) return;
  if (!user.pin) {
    alert("Nasabah ini belum atur PIN sama sekali — belum ada yang perlu direset.");
    return;
  }
  const confirmReset = confirm(
    "Reset PIN transaksi nasabah ini? Nasabah harus membuat PIN baru sendiri lewat aplikasi mobile saat login berikutnya.",
  );
  if (!confirmReset) return;
  try {
    await dualUpdate({ [`users/${uid}/pin`]: null });
    if (cache.users[uid]) delete cache.users[uid].pin;
    if (currentUID === uid && currentNasabahData) {
      delete currentNasabahData.pin;
      const txtPinEl = document.getElementById("txtPin");
      if (txtPinEl) txtPinEl.textContent = "Belum diatur";
    }
    renderNasabahTable(cache.users);
  } catch (err) {
    console.error(err);
    alert("Gagal mereset PIN. Cek koneksi atau rules Firebase.");
  }
}

// ============================================================================
// Tambah nasabah
// ============================================================================

const KELAS_LABEL = {
  Siswa: {
    label: "Kelas",
    placeholder: "Misal: 7A",
  },

  "Guru & Staff": {
    label: "Unit / Jabatan",
    placeholder: "Misal: Tata Usaha",
  },

  Umum: {
    label: "Alamat / Keterangan",
    placeholder: "Misal: Warga sekitar",
  },
};

const nasabahTipeSelect =
  document.getElementById(
    "nasabahTipe",
  );

const nasabahKelasLabel =
  document.getElementById(
    "nasabahKelasLabel",
  );

const nasabahKelasInput =
  document.getElementById(
    "nasabahKelas",
  );

function syncNasabahTipeField() {
  const cfg =
    KELAS_LABEL[
      nasabahTipeSelect.value
    ] || KELAS_LABEL.Siswa;

  nasabahKelasLabel.textContent =
    cfg.label;

  nasabahKelasInput.placeholder =
    cfg.placeholder;
}

nasabahTipeSelect.addEventListener(
  "change",
  syncNasabahTipeField,
);

syncNasabahTipeField();

document
  .getElementById("btnTambahNasabah")
  .addEventListener(
    "click",
    async () => {
      const nama =
        document
          .getElementById(
            "nasabahNama",
          )
          .value.trim();

      const tipe =
        nasabahTipeSelect.value;

      const kelas =
        nasabahKelasInput.value.trim();

      const email = document
        .getElementById("nasabahEmail")
        .value.trim()
        .toLowerCase();

      const errorEl =
        document.getElementById(
          "nasabahAddError",
        );

      errorEl.textContent = "";

      errorEl.classList.remove(
        "field-error",
      );

      if (!nama) {
        errorEl.textContent =
          "Nama nasabah wajib diisi.";

        errorEl.classList.add(
          "field-error",
        );

        return;
      }

      // Kalau email diisi, pastikan belum dipakai nasabah lain (satu
      // akun Google cuma boleh nge-link ke satu kartu nasabah).
      if (email) {
        const emailKey = sanitizeEmailKey(email);
        const existing = await dualGet(`email_to_uid/${emailKey}`);
        if (existing.exists()) {
          errorEl.textContent =
            "Email ini sudah dipakai nasabah lain.";
          errorEl.classList.add("field-error");
          return;
        }
      }

      const newUid =
        push(ref(db, "users")).key;

      if (!newUid) {
        errorEl.textContent =
          "Gagal membuat UID nasabah.";

        errorEl.classList.add(
          "field-error",
        );

        return;
      }

      // PIN transaksi SENGAJA tidak dibuatkan di sini lagi — nasabah wajib
      // atur PIN-nya sendiri (6 digit) lewat aplikasi mobile begitu login
      // pertama kali. `pin` dibiarkan kosong sampai nasabah mengisinya
      // sendiri (lihat SetupPinPage & _PinGate di lib/main.dart).
      const updates = {};
      updates[`users/${newUid}`] = {
        nama,
        tipe,
        kelas: kelas || "-",
        email: email || null,
        saldo_terakhir: 0,
      };
      if (email) {
        updates[`email_to_uid/${sanitizeEmailKey(email)}`] = newUid;
      }

      await dualUpdate(updates);

      // Tampilkan QR

      document
        .getElementById(
          "nasabahResultEmpty",
        )
        .classList.add("hidden");

      const card =
        document.getElementById(
          "nasabahResultCard",
        );

      card.classList.remove(
        "hidden",
      );

      document.getElementById(
        "nasabahResultNama",
      ).textContent = nama;

      document.getElementById(
        "nasabahResultUid",
      ).textContent = newUid;

      const qrBox =
        document.getElementById(
          "nasabahResultQr",
        );

      qrBox.innerHTML = "";

      // eslint-disable-next-line no-undef
      new QRCode(qrBox, {
        text: newUid,
        width: 150,
        height: 150,
        colorDark: "#10241B",
        colorLight: "#ffffff",
      });

      document.getElementById(
        "nasabahNama",
      ).value = "";

      nasabahKelasInput.value =
        "";

      await loadDashboard();

      renderNasabahTable(
        cache.users,
      );
      showNasabahPreview(newUid);
    },
  );

// ============================================================================
// Edit / hapus nasabah
// ============================================================================

document.getElementById("tableNasabah")?.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest("[data-copy-uid]");
  if (copyBtn) {
    copyToClipboard(copyBtn.dataset.copyUid, copyBtn);
    return;
  }

  const resetPinBtn = e.target.closest("[data-reset-pin]");
  if (resetPinBtn) {
    resetPinNasabah(resetPinBtn.dataset.resetPin);
    return;
  }

  const editBtn = e.target.closest("[data-edit-user]");
  const deleteBtn = e.target.closest("[data-delete-user]");
  const uid = editBtn?.dataset.editUser || deleteBtn?.dataset.deleteUser;
  if (!uid || !cache.users[uid]) return;
  const user = cache.users[uid];

  if (editBtn) {
    const nama = prompt("Nama nasabah:", user.nama || "");
    if (nama === null) return;
    const tipe = prompt("Tipe (Siswa / Guru & Staff / Umum):", user.tipe || "Siswa");
    if (tipe === null) return;
    const kelas = prompt("Kelas / Unit / Keterangan:", user.kelas || "-");
    if (kelas === null) return;
    const email = prompt("Email Google (kosongkan jika tidak ada):", user.email || "");
    if (email === null) return;
    if (!nama.trim()) { alert("Nama wajib diisi."); return; }
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail && cleanEmail !== (user.email || "").toLowerCase()) {
      const exists = await dualGet(`email_to_uid/${sanitizeEmailKey(cleanEmail)}`);
      if (exists.exists() && exists.val() !== uid) { alert("Email sudah dipakai nasabah lain."); return; }
    }
    const updates = {};
    updates[`users/${uid}/nama`] = nama.trim();
    updates[`users/${uid}/tipe`] = tipe.trim() || "Siswa";
    updates[`users/${uid}/kelas`] = kelas.trim() || "-";
    updates[`users/${uid}/email`] = cleanEmail || null;
    if (user.email && user.email.toLowerCase() !== cleanEmail) {
      updates[`email_to_uid/${sanitizeEmailKey(user.email)}`] = null;
    }
    if (cleanEmail) updates[`email_to_uid/${sanitizeEmailKey(cleanEmail)}`] = uid;
    try {
      await dualUpdate(updates);
      await loadDashboard();
      renderNasabahTable(cache.users);
    } catch (err) { console.error(err); alert("Gagal mengedit nasabah."); }
    return;
  }

  if (deleteBtn) {
    if (!confirm(`Hapus nasabah "${user.nama}" beserta seluruh riwayat transaksinya?`)) return;
    const updates = { [`users/${uid}`]: null, [`transactions/${uid}`]: null };
    if (user.email) updates[`email_to_uid/${sanitizeEmailKey(user.email)}`] = null;
    try {
      await dualUpdate(updates);
      await loadDashboard();
      renderNasabahTable(cache.users);
      document.getElementById("nasabahResultCard")?.classList.add("hidden");
      document.getElementById("nasabahResultEmpty")?.classList.remove("hidden");
    } catch (err) { console.error(err); alert("Gagal menghapus nasabah."); }
  }
});

// ============================================================================
// Dropdown kategori transaksi
// ============================================================================

function populateKategoriSelect() {
  if (typeof setorItemsEl !== "undefined" && setorItemsEl) {
    resetSetorItems();
  }
  if (typeof wasteOutItemsEl !== "undefined" && wasteOutItemsEl) {
    resetWasteOutItems();
    kalkulasiWasteOut();
  }
  if (typeof refreshPemilahanForm === "function") refreshPemilahanForm();
}

// ============================================================================
// Pengumuman — dibaca realtime oleh semua aplikasi mobile nasabah lewat
// node `pengumuman`. Admin cuma tulis di sini, gak perlu broadcast manual.
// ============================================================================

function formatTanggalPengumuman(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderPengumumanList() {
  const el = document.getElementById("listPengumuman");
  if (!el) return;

  el.innerHTML =
    cache.pengumuman
      .map(
        (p) => `
          <div class="pengumuman-item">
            <div>
              <div class="pengumuman-item-title">${escapeHtml(p.judul || "(tanpa judul)")}</div>
              <div class="pengumuman-item-body">${escapeHtml(p.isi || "")}</div>
              <div class="pengumuman-item-date">${formatTanggalPengumuman(p.created_at)}</div>
            </div>
            <div class="table-actions">
              <button class="link-btn is-danger" data-delete-pengumuman="${p.key}">Hapus</button>
            </div>
          </div>
        `,
      )
      .join("") ||
    `<p class="empty-note">Belum ada pengumuman. Buat yang pertama di atas.</p>`;
}

async function kirimPengumuman(judul, isi) {
  const newKey = push(ref(db, "pengumuman")).key;
  if (!newKey) throw new Error("Gagal membuat key pengumuman.");

  await dualSet(`pengumuman/${newKey}`, {
    judul,
    isi,
    created_at: Date.now(),
  });
}

async function hapusPengumuman(key) {
  await dualRemove(`pengumuman/${key}`);
}

document
  .getElementById("btnKirimPengumuman")
  ?.addEventListener("click", async () => {
    const judulEl = document.getElementById("pengumumanJudul");
    const isiEl = document.getElementById("pengumumanIsi");
    const errEl = document.getElementById("pengumumanAddError");

    const judul = judulEl?.value.trim() || "";
    const isi = isiEl?.value.trim() || "";

    if (!judul || !isi) {
      if (errEl) errEl.textContent = "Isi judul dan isi pengumuman dulu.";
      return;
    }

    if (errEl) errEl.textContent = "";

    try {
      await kirimPengumuman(judul, isi);
      cache.pengumuman = await fetchPengumuman();
      renderPengumumanList();
      if (judulEl) judulEl.value = "";
      if (isiEl) isiEl.value = "";
    } catch (err) {
      if (errEl) errEl.textContent = `Gagal mengirim pengumuman.\n${err}`;
    }
  });

document
  .getElementById("listPengumuman")
  ?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-delete-pengumuman]");
    if (!btn) return;

    if (!confirm("Hapus pengumuman ini? Nasabah gak akan lihat lagi setelah dihapus.")) return;

    try {
      await hapusPengumuman(btn.dataset.deletePengumuman);
      cache.pengumuman = await fetchPengumuman();
      renderPengumumanList();
    } catch (err) {
      alert(`Gagal menghapus pengumuman.\n${err}`);
    }
  });

// ============================================================================
// Kategori view
// ============================================================================

function renderKategoriTable(flat) {
  const dayKeys =
    last30Days().map(isoDate);

  const last30 = flat.filter(
    (t) =>
      dayKeys.includes(
        t.tanggal?.slice(0, 10),
      ) &&
      t.tipe === "Setor",
  );

  document.getElementById(
    "tableKategori",
  ).innerHTML =
    cache.kategori
      .map((k) => {
        const totalKg = last30.reduce((sum, t) => {
          return sum + getSetorItems(t)
            .filter((item) => item.kategori === k.nama)
            .reduce((sub, item) => sub + (Number(item.berat_kg) || 0), 0);
        }, 0);

        const warna =
          warnaKategori(k.nama);

        return `
          <tr>
            <td>
              <input type="text" class="kategori-nama-input text-input" data-key="${k.key}" value="${k.nama}" />
            </td>
            <td>
              <input type="number" min="0" class="kategori-harga-input" data-key="${k.key}" value="${k.harga}" />
            </td>
            <td>
              <input type="number" min="0" class="kategori-harga-jual-input" data-key="${k.key}" value="${hargaJualKategoriOf(k.nama)}" />
            </td>

            <td>
              ${formatKg(totalKg)}
            </td>

            <td class="table-actions">
              <button class="link-btn is-danger" data-delete-kategori="${k.key}">Hapus</button>
            </td>
          </tr>
        `;
      })
      .join("") ||
    `
      <tr class="loading-row">
        <td colspan="5">
          Belum ada kategori.
          Tambah dulu di atas.
        </td>
      </tr>
    `;
  updateKategoriDirty();
}

async function tambahKategori(
  nama,
  harga,
  hargaJual,
) {
  const newKey =
    push(ref(db, "kategori")).key;

  if (!newKey) {
    throw new Error(
      "Gagal membuat key kategori.",
    );
  }

  await dualSet(`kategori/${newKey}`,
    {
      nama,
      harga,
      harga_jual: hargaJual,
    },
  );
}

// Simpan banyak kategori sekaligus dalam SATU operasi tulis.
// perubahan: [{ key, namaLama, nama, harga, hargaJual }]
async function simpanSemuaKategori(perubahan) {
  const updates = {};
  const rename = new Map(); // namaLama -> namaBaru

  perubahan.forEach(({ key, namaLama, nama, harga, hargaJual }) => {
    updates[`kategori/${key}/nama`] = nama;
    updates[`kategori/${key}/harga`] = harga;
    updates[`kategori/${key}/harga_jual`] = hargaJual;
    if (namaLama !== nama) rename.set(namaLama, nama);
  });

  // Saat nama kategori diubah, ikut migrasikan nama kategori pada transaksi
  // lama supaya riwayat dan analitik tetap nyambung ke kategori yang sama.
  if (rename.size) {
    cache.flat
      .filter((tx) => tx.tipe === "Setor")
      .forEach((tx) => {
        if (Array.isArray(tx.items)) {
          tx.items.forEach((item, index) => {
            if (rename.has(item.kategori)) {
              updates[`transactions/${tx.uid}/${tx.txId}/items/${index}/kategori`] = rename.get(item.kategori);
            }
          });
        } else if (rename.has(tx.kategori)) {
          updates[`transactions/${tx.uid}/${tx.txId}/kategori`] = rename.get(tx.kategori);
        }
      });
  }

  await dualUpdate(updates);
}

// Baca semua baris tabel, bandingkan dengan data asli, ambil yang berubah saja.
function bacaPerubahanKategori() {
  const perubahan = [];
  const namaAkhir = [];
  let error = null;

  cache.kategori.forEach((k) => {
    const q = (cls) => document.querySelector(`.${cls}[data-key="${k.key}"]`);
    const namaEl = q("kategori-nama-input");
    if (!namaEl) { namaAkhir.push({ key: k.key, nama: k.nama }); return; }

    const nama = namaEl.value.trim();
    const harga = parseFloat(q("kategori-harga-input")?.value);
    const hargaJual = parseFloat(q("kategori-harga-jual-input")?.value);
    namaAkhir.push({ key: k.key, nama });

    const berubah =
      nama !== k.nama ||
      harga !== Number(k.harga) ||
      hargaJual !== hargaJualKategoriOf(k.nama);
    if (!berubah) return;

    if (!error && !nama) error = "Nama kategori tidak boleh kosong.";
    if (!error && (!Number.isFinite(harga) || harga < 0 || !Number.isFinite(hargaJual) || hargaJual < 0)) {
      error = `Harga beli dan harga jual "${nama || k.nama}" harus diisi. Boleh 0, tapi tidak boleh kosong atau minus.`;
    }
    perubahan.push({ key: k.key, namaLama: k.nama, nama, harga, hargaJual });
  });

  if (!error) {
    const seen = new Set();
    for (const { nama } of namaAkhir) {
      const low = nama.toLowerCase();
      if (seen.has(low)) { error = `Nama kategori "${nama}" dipakai lebih dari sekali.`; break; }
      seen.add(low);
    }
  }
  return { perubahan, error };
}

// Aktif/nonaktifkan tombol "Simpan semua" sesuai jumlah perubahan.
function updateKategoriDirty() {
  const btn = document.getElementById("btnSimpanSemuaKategori");
  if (!btn || !cache?.kategori) return;
  const { perubahan } = bacaPerubahanKategori();
  btn.disabled = perubahan.length === 0;
  btn.textContent = perubahan.length
    ? `Simpan semua perubahan (${perubahan.length})`
    : "Simpan semua perubahan";
}

async function hapusKategori(key) {
  await dualRemove(`kategori/${key}`);
}

document
  .getElementById("btnTambahKategori")
  .addEventListener(
    "click",
    async () => {
      const nama =
        document
          .getElementById(
            "kategoriNamaBaru",
          )
          .value.trim();

      const harga =
        parseFloat(
          document.getElementById(
            "kategoriHargaBaru",
          ).value,
        );

      const hargaJual =
        parseFloat(
          document.getElementById(
            "kategoriHargaJualBaru",
          ).value,
        );

      const errorEl =
        document.getElementById(
          "kategoriAddError",
        );

      errorEl.textContent = "";

      errorEl.classList.remove(
        "field-error",
      );

      if (
        !nama ||
        !Number.isFinite(harga) ||
        harga < 0 ||
        !Number.isFinite(hargaJual) ||
        hargaJual < 0
      ) {
        errorEl.textContent =
          "Isi nama kategori, harga beli, dan harga jual per kg. Boleh 0, tapi tidak boleh kosong atau minus.";

        errorEl.classList.add(
          "field-error",
        );

        return;
      }

      if (
        cache.kategori.some(
          (k) =>
            k.nama.toLowerCase() ===
            nama.toLowerCase(),
        )
      ) {
        errorEl.textContent =
          "Kategori dengan nama itu sudah ada.";

        errorEl.classList.add(
          "field-error",
        );

        return;
      }

      try {
        await tambahKategori(
          nama,
          harga,
          hargaJual,
        );

        document.getElementById(
          "kategoriHargaJualBaru",
        ).value = "";

        document.getElementById(
          "kategoriNamaBaru",
        ).value = "";

        document.getElementById(
          "kategoriHargaBaru",
        ).value = "";

        await loadDashboard();

        renderKategoriTable(
          cache.flat,
        );
      } catch (err) {
        console.error(err);

        errorEl.textContent =
          "Gagal menambahkan kategori. Cek koneksi atau rules Firebase.";

        errorEl.classList.add(
          "field-error",
        );
      }
    },
  );

document
  .getElementById("tableKategori")
  .addEventListener("click", async (e) => {
    const deleteBtn = e.target.closest("[data-delete-kategori]");

    if (deleteBtn) {
      const key = deleteBtn.dataset.deleteKategori;
      const item = cache.kategori.find((k) => k.key === key);
      if (!item) return;
      if (!confirm(`Hapus kategori "${item.nama}"? Transaksi lama tetap tersimpan.`)) return;
      try {
        await hapusKategori(key);
        await loadDashboard();
        renderKategoriTable(cache.flat);
      } catch (err) {
        console.error(err);
        alert("Gagal menghapus kategori. Cek rules Firebase.");
      }
      return;
    }
  });

// Deteksi edit di tabel -> hitung perubahan di tombol
document.getElementById("tableKategori").addEventListener("input", updateKategoriDirty);

// Satu tombol untuk menyimpan semua perubahan
document.getElementById("btnSimpanSemuaKategori").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const { perubahan, error } = bacaPerubahanKategori();
  if (error) { alert(error); return; }
  if (!perubahan.length) return;

  btn.disabled = true;
  btn.textContent = "Menyimpan…";
  try {
    await simpanSemuaKategori(perubahan);
  } catch (err) {
    console.error(err);
    alert("Gagal menyimpan kategori. Cek koneksi atau rules Firebase.");
    updateKategoriDirty();
    return;
  }
  try {
    await loadDashboard();
    renderKategoriTable(cache.flat);
  } catch (err) {
    console.error(err);
    alert("Perubahan sudah tersimpan, tapi gagal memuat ulang tampilan. Coba refresh halaman.");
  }
});

// ============================================================================
// Stok
// ============================================================================

function renderStokTable(flat) {
  document.getElementById(
    "tableStok",
  ).innerHTML =
    cache.kategori
      .map((k) => {
        // Stok = SEMUA setoran − SEMUA yang sudah dijual, sepanjang waktu
        // (sama dengan donut & validasi stok saat menjual). Dulu hanya 30
        // hari terakhir, jadi sampah yang disetor lebih lama tidak terhitung
        // dan pengurangan hasil jual bisa "hilang" dari tabel.
        const totalKg = Math.max(0, stokTersediaKg(k.nama, flat));

        const nilai =
          totalKg * k.harga;
        const nilaiJual =
          totalKg * hargaJualKategoriOf(k.nama);

        const warna =
          warnaKategori(k.nama);

        return `
          <tr>
            <td>
              <span
                class="pill"
                style="
                  background:${warna}1A;
                  color:${warna}
                "
              >
                ${k.nama}
              </span>
            </td>

            <td>
              ${formatKg(totalKg)}
            </td>

            <td>
              ${formatRp(nilai)}
            </td>

            <td>
              ${formatRp(nilaiJual)}
            </td>
          </tr>
        `;
      })
      .join("") ||
    `
      <tr class="loading-row">
        <td colspan="4">
          Belum ada kategori.
        </td>
      </tr>
    `;
}

// ============================================================================
// Riwayat pengeluaran sampah
// ============================================================================

// Rincian per-kategori (berat & estimasi nilai) untuk satu transaksi
// pengeluaran sampah — dipakai di tabel riwayat maupun PDF supaya
// datanya konsisten di kedua tempat.
//
// Harga jual & modal per kg dibaca dari SNAPSHOT yang disimpan saat
// pengeluaran dicatat, jadi riwayat tidak ikut berubah ketika harga kategori
// diubah belakangan. Catatan lama (sebelum ada snapshot) tidak punya data
// itu — untuk yang lama dipakai harga jual saat ini dan ditandai
// `estimasi: true` supaya kelihatan di tabel & PDF.
function wasteOutItemDetails(tx) {
  return getWasteOutItems(tx).map((item) => {
    const kg = Number(item.berat_kg) || 0;
    const tercatat = hasNumber(item.harga_jual_per_kg);
    const hargaJual = tercatat
      ? Number(item.harga_jual_per_kg)
      : hargaJualKategoriOf(item.kategori);
    const modalPerKg =
      item.modal_per_kg != null && Number.isFinite(Number(item.modal_per_kg))
        ? Number(item.modal_per_kg)
        : avgModalPerKg(item.kategori, tx.tanggal);
    // Penjualan borongan: uang per kategori adalah bagian dari satu total,
    // jadi pakai nominal bulat yang tersimpan (jumlahnya persis = total
    // borongan) dan bukan berat × harga/kg turunan.
    const borongan = tx?.mode_harga === "borongan";
    const nilai =
      borongan && hasNumber(item.pendapatan_rp) ? Number(item.pendapatan_rp) : kg * hargaJual;
    const modal = kg * modalPerKg;
    return {
      kategori: item.kategori || "Lainnya",
      kg,
      hargaJual,
      modalPerKg,
      nilai,
      modal,
      laba: nilai - modal,
      estimasi: !tercatat,
      borongan,
    };
  });
}

// Ringkasan satu transaksi pengeluaran: pendapatan, modal, laba, % untung.
function wasteOutSummary(tx) {
  const details = wasteOutItemDetails(tx);
  const kg = details.reduce((sum, d) => sum + d.kg, 0);
  const nilai = details.reduce((sum, d) => sum + d.nilai, 0);
  const modal = details.reduce((sum, d) => sum + d.modal, 0);
  const laba = nilai - modal;
  return {
    details,
    kg,
    nilai,
    modal,
    laba,
    persen: modal > 0 ? (laba / modal) * 100 : null,
    adaEstimasi: details.some((d) => d.estimasi),
  };
}

// Rincian per kategori lengkap dengan harga jual per kg saat itu.
function wasteOutRincianHtml(details) {
  if (!details.length) return "-";
  return details
    .map((d) =>
      d.borongan
        ? `<div class="rincian-line">${escapeHtml(d.kategori)} ${formatKg(d.kg)} → <strong>${formatRp(d.nilai)}</strong> <small>(bagian borongan)</small></div>`
        : `<div class="rincian-line">${escapeHtml(d.kategori)} ${formatKg(d.kg)} × <strong>${formatRp(d.hargaJual)}</strong>/kg${
          d.estimasi
            ? ' <span class="estimasi-tag" title="Harga jual saat itu tidak tercatat — memakai harga jual kategori saat ini">*</span>'
            : ""
        }</div>`,
    )
    .join("");
}

function wasteOutLabaHtml(sum) {
  const cls = sum.laba < 0 ? "profit-neg" : "profit-pos";
  return `<span class="${cls}">${formatRp(sum.laba)}</span><br/><small>${formatPct(sum.persen)}</small>`;
}

function wasteOutHistoryRowHtml(tx) {
  const date = tx.tanggal ? new Date(tx.tanggal) : null;
  const dateStr = date
    ? `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
    : "-";

  const sum = wasteOutSummary(tx);

  return `
    <tr>
      <td>${dateStr}</td>
      <td>${escapeHtml(tx.pengepul || tx.penerima || "-")}</td>
      <td>${wasteOutRincianHtml(sum.details)}</td>
      <td>${formatKg(sum.kg)}</td>
      <td>${formatRp(sum.nilai)}</td>
      <td>${wasteOutLabaHtml(sum)}</td>
      <td>${escapeHtml(tx.catatan || "-")}</td>
      <td class="table-actions">
        <button class="link-btn" data-download-wasteout="${tx.txId}">Download PDF</button>
        <button class="link-btn is-danger" data-delete-wasteout="${tx.txId}">Hapus</button>
      </td>
    </tr>
  `;
}

// Versi tanpa kolom aksi (Download/Hapus) — dipakai di panel "Pengeluaran
// Sampah Bulan Ini" pada menu Raport, karena baris di situ cuma buat
// dilihat, bukan diedit/dihapus (edit/hapus tetap lewat menu Stok).
function wasteOutHistoryRowHtmlNoActions(tx) {
  const date = tx.tanggal ? new Date(tx.tanggal) : null;
  const dateStr = date
    ? `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
    : "-";

  const sum = wasteOutSummary(tx);

  return `
    <tr>
      <td>${dateStr}</td>
      <td>${escapeHtml(tx.pengepul || tx.penerima || "-")}</td>
      <td>${wasteOutRincianHtml(sum.details)}</td>
      <td>${formatKg(sum.kg)}</td>
      <td>${formatRp(sum.nilai)}</td>
      <td>${wasteOutLabaHtml(sum)}</td>
      <td>${escapeHtml(tx.catatan || "-")}</td>
    </tr>
  `;
}

function getWasteOutHistoryRows(flat) {
  return flat
    .filter((t) => t.isWasteOut || t.tipe === "Pengeluaran Sampah")
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
}

function renderWasteOutHistory(flat) {
  const rows = getWasteOutHistoryRows(flat);

  renderPaged({
    id: "tableWasteOutHistory",
    rows,
    rowHtml: wasteOutHistoryRowHtml,
    empty: `
      <tr class="loading-row">
        <td colspan="8">Belum ada pengeluaran sampah tercatat.</td>
      </tr>
    `,
  });

  const summaryEl = document.getElementById("wasteOutHistorySummary");
  if (summaryEl) {
    const totalKg = rows.reduce((sum, tx) => sum + totalBeratWasteOut(tx), 0);
    summaryEl.textContent = rows.length
      ? `${rows.length} catatan pengeluaran • total ${formatKg(totalKg)} dikeluarkan sepanjang waktu.`
      : "Belum ada pengeluaran sampah tercatat.";
  }
}

document.getElementById("tableWasteOutHistory")?.addEventListener("click", async (e) => {
  const downloadBtn = e.target.closest("[data-download-wasteout]");
  if (downloadBtn) {
    const txId = downloadBtn.dataset.downloadWasteout;
    const tx = getWasteOutHistoryRows(cache.flat).find((t) => t.txId === txId);
    if (tx) downloadWasteOutTransactionPdf(tx);
    return;
  }

  const deleteBtn = e.target.closest("[data-delete-wasteout]");
  if (!deleteBtn) return;

  const txId = deleteBtn.dataset.deleteWasteout;
  if (!confirm("Hapus catatan pengeluaran sampah ini? Stok akan kembali seperti sebelum dikeluarkan.")) return;

  try {
    await dualUpdate({ [`waste_out/${txId}`]: null });
    await loadDashboard();
    renderStokTable(cache.flat);
    renderWasteOutHistory(cache.flat);
  } catch (err) {
    console.error(err);
    alert("Gagal menghapus catatan pengeluaran sampah. Cek koneksi atau rules Firebase.");
  }
});

// PDF satu transaksi pengeluaran sampah saja — bukan dump semua riwayat.
// Rekap gabungan sebulan penuh ada di menu Raport (lihat downloadMonthlyPdf
// dan panel "Pengeluaran Sampah Bulan Ini").
function downloadWasteOutTransactionPdf(tx) {
  if (!window.jspdf?.jsPDF) {
    alert("Library PDF belum siap. Pastikan internet aktif lalu coba lagi.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 15;
  let y = 18;

  const date = tx.tanggal ? new Date(tx.tanggal) : null;
  const dateStr = date
    ? `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
    : "-";
  const { details, kg: totalKg, nilai: totalNilai, adaEstimasi } = wasteOutSummary(tx);

  y = drawPdfHeader(doc, margin, "Bukti Pengeluaran Sampah");

  const cards = [
    ["Tanggal", dateStr],
    ["Pengepul / Penerima", String(tx.pengepul || tx.penerima || "-")],
    ["Total Berat", formatKg(totalKg)],
    ["Total Penjualan", formatRp(totalNilai)],
  ];
  const cardW = 43;
  cards.forEach(([label, value], i) => {
    const x = margin + i * (cardW + 3);
    doc.setFillColor(241, 245, 241);
    doc.roundedRect(x, y, cardW, 20, 2.5, 2.5, "F");
    doc.setTextColor(100, 112, 106);
    doc.setFontSize(7.5);
    doc.text(label, x + 4, y + 7);
    doc.setTextColor(16, 36, 27);
    doc.setFontSize(9.5);
    doc.setFont(undefined, "bold");
    doc.text(String(value).slice(0, 22), x + 4, y + 15);
    doc.setFont(undefined, "normal");
  });
  y += 30;

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Rincian per Kategori", margin, y);
  y += 5;

  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Kategori", margin + 3, y + 5);
  doc.text("Berat", margin + 60, y + 5);
  doc.text("Harga Jual / kg", margin + 100, y + 5);
  doc.text("Subtotal", margin + 145, y + 5);
  y += 7;
  doc.setFont(undefined, "normal");
  doc.setTextColor(45, 60, 53);

  if (!details.length) {
    doc.setFontSize(8.5);
    doc.text("Tidak ada rincian kategori.", margin + 3, y + 5);
    y += 10;
  }

  details.forEach((d, i) => {
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, 7, "F");
    }
    doc.setFontSize(8);
    doc.text(`${d.kategori}${d.estimasi ? " *" : ""}`, margin + 3, y + 5);
    doc.text(formatKg(d.kg), margin + 60, y + 5);
    // Borongan: harga/kg cuma turunan dari pembagian total, jadi yang
    // ditampilkan nominal bagian per kategori saja.
    doc.text(d.borongan ? "-" : formatRp(d.hargaJual), margin + 100, y + 5);
    doc.text(formatRp(d.nilai), margin + 145, y + 5);
    y += 7;
  });

  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.setFontSize(8.5);
  doc.text("Total", margin + 3, y + 5);
  doc.text(formatKg(totalKg), margin + 60, y + 5);
  doc.text(formatRp(totalNilai), margin + 145, y + 5);
  doc.setFont(undefined, "normal");
  y += 9;

  if (details.some((d) => d.borongan)) {
    doc.setFontSize(7);
    doc.setTextColor(120, 130, 125);
    doc.text("Dijual borongan: total uang dari pengepul dibagi ke tiap kategori sebanding berat x harga jual standar.", margin, y);
    y += 5;
  }

  if (adaEstimasi) {
    doc.setFontSize(7);
    doc.setTextColor(120, 130, 125);
    doc.text("* Harga jual saat transaksi tidak tercatat; memakai harga jual kategori saat dokumen dibuat.", margin, y);
    y += 5;
  }

  y += 4;
  doc.setFontSize(9.5);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Catatan", margin, y);
  y += 5;
  doc.setFont(undefined, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(45, 60, 53);
  const wrappedCatatan = doc.splitTextToSize(tx.catatan || "-", 180);
  doc.text(wrappedCatatan, margin, y);
  y += wrappedCatatan.length * 4.2 + 10;

  doc.setTextColor(120, 130, 125);
  doc.setFontSize(7);
  doc.text("Laporan dibuat otomatis dari data pengeluaran sampah yang tersimpan di Firebase.", margin, 287);
  doc.save(`pengeluaran-sampah-${tx.txId || isoDate(new Date())}.pdf`);
}

// ============================================================================
// Keuangan
// ============================================================================

// Daftar penarikan dana bank sampah (diambil dari keuntungan jual sampah),
// terbaru di atas. Disimpan terpisah di node `bank_withdrawals` supaya tidak
// bercampur dengan saldo/penarikan nasabah.
function bankWithdrawalList() {
  return Object.entries(cache.bankWithdrawals || {})
    .map(([key, w]) => ({ key, ...w }))
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
}

// Saldo keuntungan bank sampah = total laba penjualan ke lapak (semua waktu)
// dikurangi total dana yang sudah ditarik bank sampah.
function bankProfitSummary(flat = cache.flat) {
  const totalLaba = Math.round(
    getWasteOutHistoryRows(flat || []).reduce(
      (sum, tx) => sum + wasteOutSummary(tx).laba,
      0,
    ),
  );
  const totalTarik = bankWithdrawalList().reduce(
    (sum, w) => sum + (Number(w.nominal_rp) || 0),
    0,
  );
  return { totalLaba, totalTarik, saldo: totalLaba - totalTarik };
}

function bankWithdrawalRowHtml(w) {
  const d = w.tanggal ? new Date(w.tanggal) : null;
  const dateStr = d
    ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
    : "-";
  return `
    <tr>
      <td>${dateStr}</td>
      <td class="tx-amount is-out" style="font-family:var(--font-mono)">- ${formatRp(Number(w.nominal_rp) || 0)}</td>
      <td>${escapeHtml(w.catatan || "-")}</td>
      <td class="table-actions">
        <button class="link-btn is-danger" data-delete-bank-tarik="${w.key}">Hapus</button>
      </td>
    </tr>
  `;
}

function renderKeuangan(
  users,
  flat,
) {
  const dayKeys =
    last30Days().map(isoDate);

  const last30 = flat.filter(
    (t) =>
      dayKeys.includes(
        t.tanggal?.slice(0, 10),
      ),
  );

  const masuk =
    last30
      .filter(
        (t) => t.tipe === "Setor",
      )
      .reduce(
        (s, t) =>
          s + (t.total_rp || 0),
        0,
      );

  const keluar =
    last30
      .filter(
        (t) => t.tipe === "Tarik",
      )
      .reduce(
        (s, t) =>
          s + (t.total_rp || 0),
        0,
      );

  // Saldo nasabah aktif: uang milik nasabah yang masih tersimpan di bank sampah.
  const nasabahList = Object.values(users);
  const saldoAktif = nasabahList.reduce(
    (s, u) => s + (u.saldo_terakhir || 0),
    0,
  );
  const nasabahBersaldo = nasabahList.filter(
    (u) => (u.saldo_terakhir || 0) > 0,
  ).length;

  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  setText("keuanganSaldoAktif", formatRp(saldoAktif));
  setText(
    "keuanganSaldoAktifNote",
    `Milik ${nasabahBersaldo} dari ${nasabahList.length} nasabah`,
  );
  setText("keuanganMasuk", formatRp(masuk));
  setText("keuanganKeluar", formatRp(keluar));

  // Saldo keuntungan bank sampah + form tarik dana.
  const bank = bankProfitSummary(flat);
  setText("keuanganSaldoBank", formatRp(bank.saldo));
  setText(
    "keuanganSaldoBankNote",
    `Laba ${formatRp(bank.totalLaba)} − ditarik ${formatRp(bank.totalTarik)}`,
  );
  setText("bankLabaTotal", formatRp(bank.totalLaba));
  setText("bankTarikTotal", formatRp(bank.totalTarik));
  setText("bankSaldoTersedia", formatRp(bank.saldo));
  document
    .getElementById("bankSaldoTersedia")
    ?.classList.toggle("profit-neg", bank.saldo < 0);
  document
    .getElementById("keuanganSaldoBank")
    ?.classList.toggle("profit-neg", bank.saldo < 0);

  const bankDateEl = document.getElementById("bankTarikDate");
  if (bankDateEl && !bankDateEl.value) bankDateEl.value = isoDate(new Date());

  renderPaged({
    id: "tableBankTarik",
    rows: bankWithdrawalList(),
    rowHtml: bankWithdrawalRowHtml,
    empty: `<tr class="loading-row"><td colspan="4">Belum ada penarikan dana bank sampah.</td></tr>`,
  });

  renderPaged({
    id: "keuanganTxList",
    rows: flat,
    rowHtml: txRowHtml,
    empty: '<p class="empty-note">Belum ada transaksi.</p>',
  });
}

async function refreshKeuangan() {
  await loadDashboard();
  renderKeuangan(cache.users, cache.flat);
}

function initBankTarikForm() {
  const dateEl = document.getElementById("bankTarikDate");
  const nominalEl = document.getElementById("bankTarikNominal");
  const noteEl = document.getElementById("bankTarikNote");
  const errEl = document.getElementById("bankTarikError");
  const btn = document.getElementById("btnTarikBank");
  if (!btn) return;

  const showError = (msg) => {
    if (errEl) errEl.textContent = msg || "";
  };

  document.getElementById("btnTarikBankSemua")?.addEventListener("click", () => {
    const { saldo } = bankProfitSummary();
    if (nominalEl) nominalEl.value = saldo > 0 ? String(saldo) : "";
    showError(saldo > 0 ? "" : "Belum ada saldo keuntungan yang bisa ditarik.");
  });

  btn.addEventListener("click", async () => {
    showError("");

    const tanggal = dateEl?.value;
    const nominal = Math.round(Number(nominalEl?.value));
    const catatan = noteEl?.value.trim() || "";
    const { saldo } = bankProfitSummary();

    if (!tanggal) return showError("Tanggal penarikan wajib diisi.");
    if (!Number.isFinite(nominal) || nominal <= 0) {
      return showError("Isi nominal penarikan lebih dari Rp 0.");
    }
    if (nominal > saldo) {
      return showError(
        `Nominal melebihi saldo keuntungan bank sampah (${formatRp(Math.max(0, saldo))}).`,
      );
    }
    if (!catatan) return showError("Keperluan penarikan wajib diisi.");

    if (!confirm(`Tarik ${formatRp(nominal)} dari saldo keuntungan bank sampah?`)) return;

    btn.disabled = true;
    try {
      const key = push(ref(db, "bank_withdrawals")).key;
      if (!key) throw new Error("Gagal membuat key penarikan bank sampah.");

      await dualUpdate({
        [`bank_withdrawals/${key}`]: {
          tipe: "Tarik Bank Sampah",
          tanggal: new Date(`${tanggal}T12:00:00`).toISOString(),
          nominal_rp: nominal,
          catatan,
          admin_pencatat: "Admin Sekolah",
        },
      });

      if (nominalEl) nominalEl.value = "";
      if (noteEl) noteEl.value = "";
      if (dateEl) dateEl.value = isoDate(new Date());
      await refreshKeuangan();
      alert("Penarikan dana bank sampah berhasil dicatat!");
    } catch (err) {
      console.error(err);
      showError(
        "Gagal menyimpan penarikan. Cek koneksi atau rules Firebase untuk node bank_withdrawals.",
      );
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("tableBankTarik")?.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-delete-bank-tarik]");
    if (!delBtn) return;
    if (!confirm("Hapus catatan penarikan ini? Saldo keuntungan bank sampah akan bertambah lagi.")) return;

    try {
      await dualUpdate({
        [`bank_withdrawals/${delBtn.dataset.deleteBankTarik}`]: null,
      });
      await refreshKeuangan();
    } catch (err) {
      console.error(err);
      alert("Gagal menghapus catatan penarikan. Cek koneksi atau rules Firebase.");
    }
  });
}

initBankTarikForm();

// ============================================================================
// Raport
// ============================================================================

function renderRaport(
  users,
  flat,
) {
  const dayKeys =
    last30Days().map(isoDate);

  const last30 = flat.filter(
    (t) =>
      dayKeys.includes(
        t.tanggal?.slice(0, 10),
      ),
  );

  const setor30 = last30.filter(
    (t) => t.tipe === "Setor",
  );

  const totalKg =
    setor30.reduce(
      (s, t) =>
        s +
        (parseFloat(
          t.berat_kg,
        ) || 0),
      0,
    );

  const nasabahAktif =
    new Set(
      last30.map(
        (t) => t.uid,
      ),
    ).size;

  const totalNilaiSetor =
    setor30.reduce(
      (s, t) =>
        s +
        (t.total_rp || 0),
      0,
    );

  const rataRata =
    setor30.length
      ? Math.round(
          totalNilaiSetor /
            setor30.length,
        )
      : 0;

  const rows = [
    [
      "Total nasabah terdaftar",
      Object.keys(users).length,
    ],

    [
      "Total sampah disetor (30 hari)",
      formatKg(totalKg),
    ],

    [
      "Nasabah aktif (30 hari)",
      nasabahAktif,
    ],

    [
      "Rata-rata nilai setor per transaksi",
      formatRp(rataRata),
    ],

    [
      "Total transaksi (30 hari)",
      last30.length,
    ],
  ];

  document.getElementById(
    "tableRaport",
  ).innerHTML =
    rows
      .map(
        ([label, value]) => `
          <tr>
            <td>${label}</td>

            <td
              style="font-family:var(--font-mono)"
            >
              ${value}
            </td>
          </tr>
        `,
      )
      .join("");
}

// ============================================================================
// Laporan bulanan + PDF
// ============================================================================

function monthKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("id-ID", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));
}

function getMonthlyData(flat, key) {
  const [year, month] = key.split("-").map(Number);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0);
  const days = [];

  for (let day = 1; day <= end.getDate(); day += 1) {
    days.push(new Date(year, month - 1, day));
  }

  const tx = flat.filter((t) => {
    if (!t.tanggal) return false;
    const d = new Date(t.tanggal);
    return d >= start && d <= new Date(year, month - 1, end.getDate(), 23, 59, 59, 999);
  });

  const masuk = days.map((d) => {
    const k = isoDate(d);
    return tx.filter((t) => t.tanggal?.slice(0, 10) === k && t.tipe === "Setor")
      .reduce((sum, t) => sum + (Number(t.total_rp) || 0), 0);
  });

  const tarik = days.map((d) => {
    const k = isoDate(d);
    return tx.filter((t) => t.tanggal?.slice(0, 10) === k && t.tipe === "Tarik")
      .reduce((sum, t) => sum + (Number(t.total_rp) || 0), 0);
  });

  const setor = tx.filter((t) => t.tipe === "Setor");
  const tarikTx = tx.filter((t) => t.tipe === "Tarik");
  const totalKg = setor.reduce((sum, t) => sum + totalBeratTx(t), 0);
  const totalMasuk = masuk.reduce((a, b) => a + b, 0);
  const totalTarik = tarik.reduce((a, b) => a + b, 0);
  const activeCustomers = new Set(tx.filter((t) => !t.isWasteOut && t.uid).map((t) => t.uid)).size;
  const wasteOut = tx.filter((t) => t.isWasteOut || t.tipe === "Pengeluaran Sampah");
  const totalOutKg = wasteOut.reduce((sum, t) => sum + totalBeratWasteOut(t), 0);

  const categoryTotals = {};
  setor.forEach((t) => {
    getSetorItems(t).forEach((item) => {
      const k = item.kategori || "Lainnya";
      categoryTotals[k] = (categoryTotals[k] || 0) + (Number(item.berat_kg) || 0);
    });
  });

  return {
    key,
    label: monthLabel(key),
    days,
    masuk,
    tarik,
    tx,
    setor,
    tarikTx,
    totalKg,
    totalOutKg,
    wasteOut,
    totalMasuk,
    totalTarik,
    net: totalMasuk - totalTarik,
    activeCustomers,
    categoryTotals,
  };
}

// Rincian per nasabah untuk satu bulan: berapa kg & Rp yang disetor dan
// berapa Rp yang ditarik. Hanya nasabah yang punya setor/tarik di bulan itu.
// Angka Rp memakai total_rp yang sama dengan total bulanan, jadi jumlah semua
// baris selalu cocok dengan "Uang masuk" dan "Uang ditarik" di atas.
function getMonthlyNasabahRows(tx, users) {
  const map = {};
  tx.forEach((t) => {
    if (t.isWasteOut || !t.uid) return;
    if (t.tipe !== "Setor" && t.tipe !== "Tarik") return;
    const u = users?.[t.uid] || {};
    const row = (map[t.uid] ||= {
      uid: t.uid,
      nama: u.nama || t.nama || "-",
      kelas: u.kelas || t.kelas || "-",
      tipe: u.tipe || "Siswa",
      kg: 0,
      setorRp: 0,
      tarikRp: 0,
      tarikCount: 0,
    });
    if (t.tipe === "Setor") {
      row.kg += totalBeratTx(t);
      row.setorRp += Number(t.total_rp) || 0;
    } else {
      row.tarikRp += Number(t.total_rp) || 0;
      row.tarikCount += 1;
    }
  });
  const rows = Object.values(map).sort((a, b) =>
    String(a.nama).localeCompare(String(b.nama), "id"),
  );
  const totals = rows.reduce(
    (acc, r) => {
      acc.kg += r.kg;
      acc.setorRp += r.setorRp;
      acc.tarikRp += r.tarikRp;
      acc.tarikCount += r.tarikCount;
      return acc;
    },
    { kg: 0, setorRp: 0, tarikRp: 0, tarikCount: 0 },
  );
  return { rows, totals };
}

function renderMonthlyReportPreview() {
  const input = document.getElementById("reportMonth");
  const key = input?.value || monthKey(new Date());
  const data = getMonthlyData(cache.flat, key);
  const categoryRows = Object.entries(data.categoryTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([name, kg]) => `<tr><td>${name}</td><td>${formatKg(kg)}</td></tr>`)
    .join("") || '<tr><td colspan="2">Belum ada setoran pada bulan ini.</td></tr>';

  const avg = data.setor.length ? Math.round(data.totalMasuk / data.setor.length) : 0;
  const bestIndex = data.masuk.reduce((best, value, i, arr) => value > arr[best] ? i : best, 0);
  const bestDay = data.masuk[bestIndex] > 0 ? `${data.days[bestIndex].getDate()} ${monthLabel(key).split(" ")[0]}` : "-";

  document.getElementById("monthlyReportStats").innerHTML = `
    <div class="report-stat"><span>Total sampah masuk</span><strong>${formatKg(data.totalKg)}</strong></div>
    <div class="report-stat"><span>Total sampah keluar</span><strong>${formatKg(data.totalOutKg)}</strong></div>
    <div class="report-stat"><span>Uang masuk / setor</span><strong>${formatRp(data.totalMasuk)}</strong></div>
    <div class="report-stat"><span>Uang ditarik</span><strong>${formatRp(data.totalTarik)}</strong></div>
    <div class="report-stat"><span>Saldo bersih arus transaksi</span><strong>${formatRp(data.net)}</strong></div>
    <div class="report-stat"><span>Nasabah aktif</span><strong>${data.activeCustomers}</strong></div>
    <div class="report-stat"><span>Total transaksi</span><strong>${data.tx.length}</strong></div>
    <div class="report-stat"><span>Pendapatan jual ke lapak</span><strong>${formatRp(wasteOutTotals(data.wasteOut).nilai)}</strong></div>
    <div class="report-stat"><span>Laba penjualan</span><strong>${formatRp(wasteOutTotals(data.wasteOut).laba)} (${formatPct(wasteOutTotals(data.wasteOut).persen)})</strong></div>
  `;

  document.getElementById("monthlyCategoryBody").innerHTML = categoryRows;

  const wasteOutRows = data.wasteOut
    .slice()
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
  const wasteOutBodyEl = document.getElementById("monthlyWasteOutBody");
  if (wasteOutBodyEl) {
    renderPaged({
      id: "monthlyWasteOutBody",
      rows: wasteOutRows,
      resetKey: data.label,
      rowHtml: wasteOutHistoryRowHtmlNoActions,
      empty: `<tr class="loading-row"><td colspan="7">Belum ada pengeluaran sampah pada bulan ini.</td></tr>`,
    });
  }
  const wasteOutSummaryEl = document.getElementById("monthlyWasteOutSummary");
  if (wasteOutSummaryEl) {
    const totalNilaiOut = wasteOutRows.reduce(
      (sum, tx) => sum + wasteOutSummary(tx).nilai,
      0,
    );
    const totalLabaOut = wasteOutRows.reduce(
      (sum, tx) => sum + wasteOutSummary(tx).laba,
      0,
    );
    wasteOutSummaryEl.textContent = wasteOutRows.length
      ? `${wasteOutRows.length} catatan • total ${formatKg(data.totalOutKg)} dikeluarkan • nilai jual ${formatRp(totalNilaiOut)} • laba ${formatRp(totalLabaOut)} pada ${data.label}.`
      : `Belum ada pengeluaran sampah pada ${data.label}.`;
  }

  const nasabahBodyEl = document.getElementById("monthlyNasabahBody");
  if (nasabahBodyEl) {
    const { rows: nasabahRows, totals: nt } = getMonthlyNasabahRows(data.tx, cache.users);
    renderPaged({
      id: "monthlyNasabahBody",
      rows: nasabahRows,
      resetKey: data.label,
      rowHtml: (r) => `<tr>
              <td><strong>${escapeHtml(r.nama)}</strong></td>
              <td>${escapeHtml(r.kelas)} (${escapeHtml(r.tipe)})</td>
              <td>${formatKg(r.kg)}</td>
              <td style="font-family:var(--font-mono)">${formatRp(r.setorRp)}</td>
              <td style="font-family:var(--font-mono)">${formatRp(r.tarikRp)}</td>
              <td>${r.tarikCount ? `${r.tarikCount}x` : "-"}</td>
            </tr>`,
      footer: `<tr style="font-weight:700">
          <td colspan="2">Total (${nasabahRows.length} nasabah)</td>
          <td>${formatKg(nt.kg)}</td>
          <td style="font-family:var(--font-mono)">${formatRp(nt.setorRp)}</td>
          <td style="font-family:var(--font-mono)">${formatRp(nt.tarikRp)}</td>
          <td>${nt.tarikCount}x</td>
        </tr>`,
      empty: `<tr class="loading-row"><td colspan="6">Belum ada setoran atau penarikan nasabah pada bulan ini.</td></tr>`,
    });
    const nasabahSummaryEl = document.getElementById("monthlyNasabahSummary");
    if (nasabahSummaryEl) {
      nasabahSummaryEl.textContent = nasabahRows.length
        ? `${nasabahRows.length} nasabah bertransaksi pada ${data.label} • total setoran ${formatRp(nt.setorRp)} • total ditarik ${formatRp(nt.tarikRp)}.`
        : `Belum ada setoran atau penarikan nasabah pada ${data.label}.`;
    }
  }

  document.getElementById("monthlyAnalysis").textContent = data.tx.length
    ? `Bulan ${data.label}: tercatat ${data.tx.length} transaksi dari ${data.activeCustomers} nasabah aktif. Setoran menghasilkan ${formatKg(data.totalKg)} sampah dengan nilai ${formatRp(data.totalMasuk)}. Sampah yang dikeluarkan ke pengepul/pihak lain mencapai ${formatKg(data.totalOutKg)}. Penarikan saldo mencapai ${formatRp(data.totalTarik)}. Hari dengan pemasukan setor tertinggi adalah ${bestDay}. Rata-rata nilai setiap transaksi setor ${formatRp(avg)}.`
    : `Belum ada transaksi pada ${data.label}.`;
}

function drawPdfChart(doc, data, x, y, width, height) {
  const left = x + 38;
  const right = x + width - 10;
  const top = y + 12;
  const bottom = y + height - 24;
  const max = Math.max(1, ...data.masuk, ...data.tarik);
  const stepX = (right - left) / Math.max(1, data.days.length - 1);
  const py = (v) => bottom - (v / max) * (bottom - top);

  doc.setDrawColor(220, 228, 223);
  doc.setLineWidth(0.35);
  for (let i = 0; i <= 4; i += 1) {
    const gy = top + ((bottom - top) * i) / 4;
    doc.line(left, gy, right, gy);
    doc.setFontSize(7);
    doc.setTextColor(100, 112, 106);
    doc.text(formatRp(max * (1 - i / 4)), x + 2, gy + 2);
  }

  const drawSeries = (values, color) => {
    doc.setDrawColor(...color);
    doc.setFillColor(...color);
    doc.setLineWidth(1.1);
    for (let i = 1; i < values.length; i += 1) {
      doc.line(left + (i - 1) * stepX, py(values[i - 1]), left + i * stepX, py(values[i]));
    }
    values.forEach((v, i) => {
      if (v <= 0) return;
      doc.circle(left + i * stepX, py(v), 1.2, "F");
    });
  };

  drawSeries(data.masuk, [30, 122, 76]);
  drawSeries(data.tarik, [18, 168, 131]);

  doc.setFontSize(7);
  doc.setTextColor(90, 103, 96);
  data.days.forEach((d, i) => {
    if (i % 5 !== 0 && i !== data.days.length - 1) return;
    doc.text(`${d.getDate()}/${d.getMonth() + 1}`, left + i * stepX - 5, bottom + 12);
  });

  doc.setDrawColor(30, 122, 76);
  doc.setLineWidth(1.5);
  doc.line(x + 50, y + height - 5, x + 62, y + height - 5);
  doc.setTextColor(55, 70, 63);
  doc.text("Masuk", x + 65, y + height - 3);
  doc.setDrawColor(18, 168, 131);
  doc.line(x + 100, y + height - 5, x + 112, y + height - 5);
  doc.setTextColor(55, 70, 63);
  doc.text("Narik", x + 115, y + height - 3);
}

async function downloadMonthlyPdf() {
  const input = document.getElementById("reportMonth");
  const key = input?.value || monthKey(new Date());
  const data = getMonthlyData(cache.flat, key);

  if (!window.jspdf?.jsPDF) {
    alert("Library PDF belum siap. Pastikan internet aktif lalu coba lagi.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 15;
  let y = 18;

  y = drawPdfHeader(doc, margin, `Rekapan Bulanan — ${data.label}`);

  const cards = [
    ["Sampah masuk", formatKg(data.totalKg)],
    ["Uang masuk", formatRp(data.totalMasuk)],
    ["Uang ditarik", formatRp(data.totalTarik)],
    ["Saldo bersih", formatRp(data.net)],
  ];
  const cardW = 43;
  cards.forEach(([label, value], i) => {
    const x = margin + i * (cardW + 3);
    doc.setFillColor(241, 245, 241);
    doc.roundedRect(x, y, cardW, 20, 2.5, 2.5, "F");
    doc.setTextColor(100, 112, 106);
    doc.setFontSize(7.5);
    doc.text(label, x + 4, y + 7);
    doc.setTextColor(16, 36, 27);
    doc.setFontSize(10);
    doc.setFont(undefined, "bold");
    doc.text(value, x + 4, y + 15);
    doc.setFont(undefined, "normal");
  });
  y += 28;

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Arus Transaksi Harian", margin, y);
  y += 3;
  drawPdfChart(doc, data, margin, y, 180, 78);
  y += 86;

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.text("Analisis", margin, y);
  y += 6;
  doc.setFont(undefined, "normal");
  doc.setFontSize(8.5);
  const avg = data.setor.length ? Math.round(data.totalMasuk / data.setor.length) : 0;
  const bestIndex = data.masuk.reduce((best, value, i, arr) => value > arr[best] ? i : best, 0);
  const bestDay = data.masuk[bestIndex] > 0 ? `${data.days[bestIndex].getDate()}/${data.days[bestIndex].getMonth() + 1}` : "-";
  const analysis = `Pada ${data.label}, terdapat ${data.tx.length} transaksi dari ${data.activeCustomers} nasabah aktif. Sampah yang masuk mencapai ${formatKg(data.totalKg)} dengan nilai setor ${formatRp(data.totalMasuk)}. Sampah yang dikeluarkan ke pengepul/pihak lain mencapai ${formatKg(data.totalOutKg)}. Penarikan saldo mencapai ${formatRp(data.totalTarik)}, sehingga arus bersih sebesar ${formatRp(data.net)}. Pemasukan setor tertinggi terjadi pada ${bestDay}, dengan rata-rata nilai transaksi setor ${formatRp(avg)}.`;
  const lines = doc.splitTextToSize(analysis, 180);
  doc.text(lines, margin, y);
  y += lines.length * 4 + 7;

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.text("Rekap Kategori Sampah", margin, y);
  y += 5;
  doc.setFont(undefined, "normal");
  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Kategori", margin + 3, y + 5);
  doc.text("Total", margin + 150, y + 5);
  y += 7;
  doc.setTextColor(45, 60, 53);

  Object.entries(data.categoryTotals).sort((a, b) => b[1] - a[1]).forEach(([name, kg], i) => {
    if (y > 275) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, 7, "F");
    }
    doc.text(name, margin + 3, y + 5);
    doc.text(formatKg(kg), margin + 150, y + 5);
    y += 7;
  });

  y += 10;
  if (y > 260) {
    doc.addPage();
    y = 18;
  }

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Pengeluaran Sampah Bulan Ini", margin, y);
  y += 5;
  doc.setFont(undefined, "normal");
  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Tanggal", margin + 3, y + 5);
  doc.text("Pengepul/Penerima", margin + 28, y + 5);
  doc.text("Total Kg", margin + 100, y + 5);
  doc.text("Nilai Jual", margin + 125, y + 5);
  doc.text("Laba", margin + 155, y + 5);
  y += 7;
  doc.setTextColor(45, 60, 53);

  const wasteOutRows = data.wasteOut
    .slice()
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));

  if (!wasteOutRows.length) {
    doc.setFontSize(8.5);
    doc.text("Belum ada pengeluaran sampah pada bulan ini.", margin + 3, y + 5);
    y += 10;
  }

  wasteOutRows.forEach((tx, i) => {
    const txDate = tx.tanggal ? new Date(tx.tanggal) : null;
    const txDateStr = txDate
      ? `${txDate.getDate()}/${txDate.getMonth() + 1}/${txDate.getFullYear()}`
      : "-";
    const rowSum = wasteOutSummary(tx);
    const rowTotalKg = rowSum.kg;
    const rowTotalNilai = rowSum.nilai;
    const labaText = `${formatRp(rowSum.laba)} (${formatPct(rowSum.persen)})`;

    if (y > 280) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, 7, "F");
    }
    doc.setFontSize(8);
    doc.setTextColor(45, 60, 53);
    doc.text(txDateStr, margin + 3, y + 5);
    doc.text(String(tx.pengepul || tx.penerima || "-").slice(0, 30), margin + 28, y + 5);
    doc.text(formatKg(rowTotalKg), margin + 100, y + 5);
    doc.text(formatRp(rowTotalNilai), margin + 125, y + 5);
    doc.text(labaText.slice(0, 24), margin + 155, y + 5);
    y += 7;
  });

  if (wasteOutRows.length) {
    const tot = wasteOutRows.reduce(
      (acc, tx) => {
        const r = wasteOutSummary(tx);
        acc.nilai += r.nilai;
        acc.modal += r.modal;
        return acc;
      },
      { nilai: 0, modal: 0 },
    );
    const laba = tot.nilai - tot.modal;
    y += 3;
    if (y > 270) {
      doc.addPage();
      y = 18;
    }
    doc.setFont(undefined, "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(16, 36, 27);
    doc.text(
      `Penjualan ${formatRp(tot.nilai)}  |  Modal ${formatRp(tot.modal)}  |  Laba ${formatRp(laba)} (${formatPct(tot.modal > 0 ? (laba / tot.modal) * 100 : null)})`,
      margin,
      y + 4,
    );
    doc.setFont(undefined, "normal");
    y += 8;
  }

  // --- Rincian per nasabah (setoran & total yang ditarik)
  const { rows: nasabahRows, totals: nasabahTot } = getMonthlyNasabahRows(data.tx, cache.users);
  y += 8;
  if (y > 250) {
    doc.addPage();
    y = 18;
  }
  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Rincian per Nasabah", margin, y);
  y += 5;
  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Nama", margin + 3, y + 5);
  doc.text("Kelas / Tipe", margin + 55, y + 5);
  doc.text("Disetor", margin + 100, y + 5);
  doc.text("Total Setoran", margin + 122, y + 5);
  doc.text("Total Ditarik", margin + 152, y + 5);
  y += 7;
  doc.setFont(undefined, "normal");
  doc.setTextColor(45, 60, 53);

  if (!nasabahRows.length) {
    doc.setFontSize(8.5);
    doc.text("Belum ada setoran atau penarikan nasabah pada bulan ini.", margin + 3, y + 5);
    y += 10;
  }

  nasabahRows.forEach((r, i) => {
    if (y > 278) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, 7, "F");
    }
    doc.setFontSize(8);
    doc.setTextColor(45, 60, 53);
    doc.text(String(r.nama).slice(0, 26), margin + 3, y + 5);
    doc.text(`${r.kelas} (${r.tipe})`.slice(0, 24), margin + 55, y + 5);
    doc.text(formatKg(r.kg), margin + 100, y + 5);
    doc.text(formatRp(r.setorRp), margin + 122, y + 5);
    doc.text(formatRp(r.tarikRp), margin + 152, y + 5);
    y += 7;
  });

  if (nasabahRows.length) {
    if (y > 276) {
      doc.addPage();
      y = 18;
    }
    doc.setDrawColor(200, 210, 204);
    doc.setLineWidth(0.3);
    doc.line(margin, y + 1, margin + 180, y + 1);
    doc.setFont(undefined, "bold");
    doc.setFontSize(8);
    doc.setTextColor(16, 36, 27);
    doc.text(`Total (${nasabahRows.length} nasabah)`, margin + 3, y + 6);
    doc.text(formatKg(nasabahTot.kg), margin + 100, y + 6);
    doc.text(formatRp(nasabahTot.setorRp), margin + 122, y + 6);
    doc.text(formatRp(nasabahTot.tarikRp), margin + 152, y + 6);
    doc.setFont(undefined, "normal");
    y += 10;
  }

  doc.setTextColor(120, 130, 125);
  doc.setFontSize(7);
  doc.text("Laporan dibuat otomatis dari transaksi yang tersimpan di Firebase.", margin, 287);
  doc.save(`rekapan-${key}.pdf`);
}

document.getElementById("btnDownloadReport")?.addEventListener("click", downloadMonthlyPdf);

document.getElementById("reportMonth")?.addEventListener("change", renderMonthlyReportPreview);

function initMonthlyReport() {
  const input = document.getElementById("reportMonth");
  if (!input) return;
  input.value = monthKey(new Date());
  renderMonthlyReportPreview();
  renderNasabahRecapTable();
}

// ============================================================================
// Rekap Nasabah (total kg & uang per nasabah, sepanjang waktu)
// ============================================================================

function getNasabahRecap(users, flat) {
  const recap = Object.entries(users || {}).map(([uid, u]) => {
    const txUser = flat.filter((t) => t.uid === uid && !t.isWasteOut);
    let totalKg = 0;
    let totalSetorRp = 0;
    let totalTarikRp = 0;
    // Rincian per kategori: berapa kg & berapa Rp yang disetor nasabah ini
    // di tiap kategori sampah, sepanjang waktu — dipakai buat detail di
    // tabel & PDF rekap nasabah.
    const kategoriMap = {};

    txUser.forEach((t) => {
      if (t.tipe === "Setor") {
        totalKg += totalBeratTx(t);
        const items = getSetorItems(t);
        totalSetorRp += totalNilaiItems(items);
        items.forEach((item) => {
          const kategori = item.kategori || "Lainnya";
          const berat = Number(item.berat_kg) || 0;
          const nilai =
            berat * hargaItemOf(item);
          if (!kategoriMap[kategori]) {
            kategoriMap[kategori] = { kategori, kg: 0, rp: 0 };
          }
          kategoriMap[kategori].kg += berat;
          kategoriMap[kategori].rp += nilai;
        });
      } else if (t.tipe === "Tarik") {
        totalTarikRp += Number(t.total_rp) || 0;
      }
    });

    const kategoriBreakdown = Object.values(kategoriMap).sort(
      (a, b) => b.kg - a.kg,
    );

    return {
      uid,
      nama: u.nama || "-",
      kelas: u.kelas || "-",
      tipe: u.tipe || "Siswa",
      totalKg,
      totalSetorRp,
      totalTarikRp,
      saldo: Number(u.saldo_terakhir) || 0,
      kategoriBreakdown,
    };
  });

  recap.sort((a, b) => b.saldo - a.saldo);
  return recap;
}

// Baris rincian kategori yang muncul di bawah baris nasabah waktu di-klik
// "Detail" — nampilin disetor apa aja & berapa kg di masing-masing kategori.
function renderKategoriBreakdownCell(breakdown) {
  if (!breakdown.length) {
    return `<span class="empty-note" style="margin:0">Belum ada setoran.</span>`;
  }
  return `
    <div class="recap-breakdown">
      ${breakdown
        .map(
          (b) => `
            <div class="recap-breakdown-item">
              <span class="recap-breakdown-kategori">${escapeHtml(b.kategori)}</span>
              <span class="recap-breakdown-kg">${formatKg(b.kg)}</span>
              <span class="recap-breakdown-rp">${formatRp(b.rp)}</span>
            </div>
          `,
        )
        .join("")}
    </div>
  `;
}

function renderNasabahRecapTable() {
  const body = document.getElementById("tableRekapNasabah");
  if (!body) return;
  const recap = getNasabahRecap(cache.users, cache.flat);

  renderPaged({
    id: "tableRekapNasabah",
    rows: recap,
    rowHtml: (r, i) => `
        <tr class="recap-row" data-recap-toggle="${i}">
          <td>${escapeHtml(r.nama)}</td>
          <td>${escapeHtml(r.kelas)} (${escapeHtml(r.tipe)})</td>
          <td>${formatKg(r.totalKg)}</td>
          <td style="font-family:var(--font-mono)">${formatRp(r.totalSetorRp)}</td>
          <td style="font-family:var(--font-mono)">${formatRp(r.totalTarikRp)}</td>
          <td style="font-family:var(--font-mono)">${formatRp(r.saldo)}</td>
          <td>
            <button type="button" class="link-btn" data-recap-toggle-btn="${i}">Detail ▾</button>
          </td>
        </tr>
        <tr class="recap-detail-row hidden" id="recapDetail${i}">
          <td colspan="7">
            <p class="field-label" style="margin:0 0 8px">Rincian setoran per kategori</p>
            ${renderKategoriBreakdownCell(r.kategoriBreakdown)}
          </td>
        </tr>
      `,
    empty: `<tr class="loading-row"><td colspan="7">Belum ada nasabah terdaftar.</td></tr>`,
  });
}

// Toggle buka/tutup baris detail kategori per nasabah (event delegation
// karena isi tabel di-render ulang tiap kali ada perubahan data).
document.getElementById("tableRekapNasabah")?.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-recap-toggle-btn]");
  if (!trigger) return;
  const idx = trigger.dataset.recapToggleBtn;
  const detailRow = document.getElementById(`recapDetail${idx}`);
  if (!detailRow) return;
  const isHidden = detailRow.classList.contains("hidden");
  detailRow.classList.toggle("hidden", !isHidden);
  trigger.textContent = isHidden ? "Detail ▴" : "Detail ▾";
});

function downloadNasabahRecapPdf() {
  if (!window.jspdf?.jsPDF) {
    alert("Library PDF belum siap. Pastikan internet aktif lalu coba lagi.");
    return;
  }

  const recap = getNasabahRecap(cache.users, cache.flat);
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 15;
  let y = 18;

  y = drawPdfHeader(doc, margin, "Rekap Nasabah");

  const totalKg = recap.reduce((sum, r) => sum + r.totalKg, 0);
  const totalSetorRp = recap.reduce((sum, r) => sum + r.totalSetorRp, 0);
  const totalTarikRp = recap.reduce((sum, r) => sum + r.totalTarikRp, 0);
  const totalSaldo = recap.reduce((sum, r) => sum + r.saldo, 0);

  const cards = [
    ["Jumlah nasabah", String(recap.length)],
    ["Total sampah disetor", formatKg(totalKg)],
    ["Total nilai setoran", formatRp(totalSetorRp)],
    ["Total penarikan", formatRp(totalTarikRp)],
    ["Total saldo aktif", formatRp(totalSaldo)],
  ];
  const cardW = (180 - 3 * (cards.length - 1)) / cards.length;
  cards.forEach(([label, value], i) => {
    const x = margin + i * (cardW + 3);
    doc.setFillColor(241, 245, 241);
    doc.roundedRect(x, y, cardW, 20, 2.5, 2.5, "F");
    doc.setTextColor(100, 112, 106);
    doc.setFontSize(7.5);
    doc.text(label, x + 4, y + 7);
    doc.setTextColor(16, 36, 27);
    doc.setFontSize(9);
    doc.setFont(undefined, "bold");
    doc.text(value, x + 4, y + 15);
    doc.setFont(undefined, "normal");
  });
  y += 30;

  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Rincian per Nasabah", margin, y);
  y += 5;

  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Nama", margin + 3, y + 5);
  doc.text("Kelas / Tipe", margin + 45, y + 5);
  doc.text("Total Kg", margin + 82, y + 5);
  doc.text("Total Setoran", margin + 102, y + 5);
  doc.text("Total Penarikan", margin + 131, y + 5);
  doc.text("Saldo", margin + 160, y + 5);
  y += 7;
  doc.setFont(undefined, "normal");
  doc.setTextColor(45, 60, 53);

  recap.forEach((r, i) => {
    // Rincian per kategori (setor apa aja & berapa kg/Rp) dicetak sebagai
    // baris kecil di bawah baris utama nasabah, dibungkus otomatis kalau
    // kepanjangan supaya gak kepotong.
    const breakdownText = r.kategoriBreakdown.length
      ? r.kategoriBreakdown
          .map((b) => `${b.kategori} ${formatKg(b.kg)} (${formatRp(b.rp)})`)
          .join("   •   ")
      : "Belum ada setoran";
    const wrapped = doc.splitTextToSize(`Rincian: ${breakdownText}`, 174);
    const rowHeight = 7 + wrapped.length * 4;

    if (y + rowHeight > 280) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, rowHeight, "F");
    }
    doc.setFontSize(8);
    doc.setTextColor(45, 60, 53);
    doc.text(String(r.nama).slice(0, 24), margin + 3, y + 5);
    doc.text(`${r.kelas} (${r.tipe})`.slice(0, 22), margin + 45, y + 5);
    doc.text(formatKg(r.totalKg), margin + 82, y + 5);
    doc.text(formatRp(r.totalSetorRp), margin + 102, y + 5);
    doc.text(formatRp(r.totalTarikRp), margin + 131, y + 5);
    doc.text(formatRp(r.saldo), margin + 160, y + 5);

    doc.setFontSize(6.7);
    doc.setTextColor(100, 112, 106);
    wrapped.forEach((line, li) => {
      doc.text(line, margin + 3, y + 5 + 4.2 * (li + 1));
    });
    doc.setTextColor(45, 60, 53);

    y += rowHeight;
  });

  doc.setTextColor(120, 130, 125);
  doc.setFontSize(7);
  doc.text("Laporan dibuat otomatis dari data nasabah & transaksi yang tersimpan di Firebase.", margin, 287);
  doc.save(`rekap-nasabah-${isoDate(new Date())}.pdf`);
}

document.getElementById("btnDownloadRekapNasabah")?.addEventListener("click", downloadNasabahRecapPdf);

// ============================================================================
// Keuntungan — hasil jual sampah ke lapak dibanding modal beli dari nasabah
// ============================================================================
//
// Pendapatan = berat × HARGA JUAL (snapshot saat dijual ke lapak)
// Modal      = berat × rata-rata HARGA BELI dari nasabah (snapshot saat dijual)
// Laba       = Pendapatan − Modal
// % Untung   = Laba ÷ Modal × 100  (berapa persen untung dari modal)
// Margin     = Laba ÷ Pendapatan × 100

function wasteOutTotals(rows) {
  const tot = rows.reduce(
    (acc, tx) => {
      const r = wasteOutSummary(tx);
      acc.kg += r.kg;
      acc.nilai += r.nilai;
      acc.modal += r.modal;
      if (r.adaEstimasi) acc.adaEstimasi = true;
      return acc;
    },
    { kg: 0, nilai: 0, modal: 0, adaEstimasi: false },
  );
  const laba = tot.nilai - tot.modal;
  return {
    ...tot,
    laba,
    persen: tot.modal > 0 ? (laba / tot.modal) * 100 : null,
    margin: tot.nilai > 0 ? (laba / tot.nilai) * 100 : null,
  };
}

function getProfitData(flat, period) {
  const rows = getWasteOutHistoryRows(flat).filter(
    (tx) => period === "all" || (tx.tanggal && monthKey(tx.tanggal) === period),
  );
  const totals = wasteOutTotals(rows);

  const perKategori = {};
  rows.forEach((tx) => {
    wasteOutItemDetails(tx).forEach((d) => {
      const acc = (perKategori[d.kategori] ||= { kategori: d.kategori, kg: 0, nilai: 0, modal: 0 });
      acc.kg += d.kg;
      acc.nilai += d.nilai;
      acc.modal += d.modal;
    });
  });
  const kategoriRows = Object.values(perKategori)
    .map((k) => ({
      ...k,
      laba: k.nilai - k.modal,
      persen: k.modal > 0 ? ((k.nilai - k.modal) / k.modal) * 100 : null,
      beliPerKg: k.kg > 0 ? k.modal / k.kg : 0,
      jualPerKg: k.kg > 0 ? k.nilai / k.kg : 0,
    }))
    .sort((a, b) => b.laba - a.laba);

  return { period, rows, totals, kategoriRows };
}

function profitPeriodLabel(period) {
  return period === "all" ? "Semua Waktu" : monthLabel(period);
}

function currentProfitPeriod() {
  return document.getElementById("profitPeriod")?.value || "all";
}

function renderKeuntungan() {
  const select = document.getElementById("profitPeriod");
  if (!select) return;

  // Pilihan periode: semua waktu + setiap bulan yang punya penjualan + bulan ini.
  const previous = select.value || "all";
  const months = new Set([monthKey(new Date())]);
  getWasteOutHistoryRows(cache.flat).forEach((tx) => {
    if (tx.tanggal) months.add(monthKey(tx.tanggal));
  });
  const sorted = [...months].sort().reverse();
  select.innerHTML =
    `<option value="all">Semua waktu</option>` +
    sorted.map((m) => `<option value="${m}">${escapeHtml(monthLabel(m))}</option>`).join("");
  select.value = [...select.options].some((o) => o.value === previous) ? previous : "all";

  const data = getProfitData(cache.flat, select.value);
  const t = data.totals;

  document.getElementById("profitStats").innerHTML = `
    <div class="report-stat"><span>Pendapatan (jual ke lapak)</span><strong>${formatRp(t.nilai)}</strong></div>
    <div class="report-stat"><span>Modal (beli dari nasabah)</span><strong>${formatRp(t.modal)}</strong></div>
    <div class="report-stat report-stat--profit"><span>Keuntungan</span><strong class="${t.laba < 0 ? "profit-neg" : "profit-pos"}">${formatRp(t.laba)}</strong></div>
    <div class="report-stat report-stat--profit"><span>Persentase untung</span><strong class="${t.laba < 0 ? "profit-neg" : "profit-pos"}">${formatPct(t.persen)}</strong><small>laba ÷ modal</small></div>
    <div class="report-stat"><span>Margin penjualan</span><strong>${formatPct(t.margin)}</strong><small>laba ÷ pendapatan</small></div>
    <div class="report-stat"><span>Sampah terjual</span><strong>${formatKg(t.kg)}</strong><small>${data.rows.length} penjualan</small></div>
  `;

  document.getElementById("profitKategoriBody").innerHTML =
    data.kategoriRows
      .map(
        (k) => `<tr>
          <td><strong>${escapeHtml(k.kategori)}</strong></td>
          <td>${formatKg(k.kg)}</td>
          <td>${formatRp(k.beliPerKg)}</td>
          <td>${formatRp(k.jualPerKg)}</td>
          <td>${formatRp(k.modal)}</td>
          <td>${formatRp(k.nilai)}</td>
          <td class="${k.laba < 0 ? "profit-neg" : "profit-pos"}">${formatRp(k.laba)}</td>
          <td>${formatPct(k.persen)}</td>
        </tr>`,
      )
      .join("") ||
    `<tr class="loading-row"><td colspan="8">Belum ada penjualan pada periode ini.</td></tr>`;

  renderPaged({
    id: "profitTxBody",
    rows: data.rows,
    resetKey: select.value,
    rowHtml: (tx) => {
        const sum = wasteOutSummary(tx);
        const d = tx.tanggal ? new Date(tx.tanggal) : null;
        const dateStr = d ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : "-";
        return `<tr>
          <td>${dateStr}</td>
          <td>${escapeHtml(tx.pengepul || tx.penerima || "-")}</td>
          <td>${wasteOutRincianHtml(sum.details)}</td>
          <td>${formatRp(sum.nilai)}</td>
          <td>${formatRp(sum.modal)}</td>
          <td class="${sum.laba < 0 ? "profit-neg" : "profit-pos"}">${formatRp(sum.laba)}</td>
          <td>${formatPct(sum.persen)}</td>
        </tr>`;
    },
    empty: `<tr class="loading-row"><td colspan="7">Belum ada penjualan pada periode ini.</td></tr>`,
  });

  const noteEl = document.getElementById("profitNote");
  if (noteEl) {
    noteEl.textContent = t.adaEstimasi
      ? "* Ada penjualan lama yang harga jualnya tidak tercatat saat itu, jadi dihitung memakai harga jual kategori saat ini. Penjualan baru selalu menyimpan harga saat transaksi."
      : "";
  }
}

document.getElementById("profitPeriod")?.addEventListener("change", renderKeuntungan);

function downloadProfitPdf() {
  if (!window.jspdf?.jsPDF) {
    alert("Library PDF belum siap. Pastikan internet aktif lalu coba lagi.");
    return;
  }

  const period = currentProfitPeriod();
  const data = getProfitData(cache.flat, period);
  const t = data.totals;
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 15;
  let y = 18;

  y = drawPdfHeader(doc, margin, `Laporan Keuntungan — ${profitPeriodLabel(period)}`);

  const cards = [
    ["Pendapatan", formatRp(t.nilai)],
    ["Modal", formatRp(t.modal)],
    ["Keuntungan", formatRp(t.laba)],
    ["Persentase untung", formatPct(t.persen)],
  ];
  const cardW = 43;
  cards.forEach(([label, value], i) => {
    const x = margin + i * (cardW + 3);
    doc.setFillColor(241, 245, 241);
    doc.roundedRect(x, y, cardW, 20, 2.5, 2.5, "F");
    doc.setTextColor(100, 112, 106);
    doc.setFontSize(7.5);
    doc.text(label, x + 4, y + 7);
    doc.setTextColor(16, 36, 27);
    doc.setFontSize(10);
    doc.setFont(undefined, "bold");
    doc.text(String(value).slice(0, 20), x + 4, y + 15);
    doc.setFont(undefined, "normal");
  });
  y += 26;

  doc.setFontSize(8);
  doc.setTextColor(100, 112, 106);
  doc.text(
    `Sampah terjual ${formatKg(t.kg)} dalam ${data.rows.length} penjualan. Margin penjualan ${formatPct(t.margin)}. Persentase untung = laba ÷ modal.`,
    margin,
    y,
  );
  y += 8;

  // --- Per kategori
  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Keuntungan per Kategori", margin, y);
  y += 5;
  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Kategori", margin + 3, y + 5);
  doc.text("Terjual", margin + 42, y + 5);
  doc.text("Harga Beli/kg", margin + 66, y + 5);
  doc.text("Harga Jual/kg", margin + 96, y + 5);
  doc.text("Laba", margin + 128, y + 5);
  doc.text("% Untung", margin + 160, y + 5);
  y += 7;
  doc.setFont(undefined, "normal");
  doc.setTextColor(45, 60, 53);

  if (!data.kategoriRows.length) {
    doc.setFontSize(8.5);
    doc.text("Belum ada penjualan pada periode ini.", margin + 3, y + 5);
    y += 10;
  }
  data.kategoriRows.forEach((k, i) => {
    if (y > 275) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, 7, "F");
    }
    doc.setFontSize(8);
    doc.text(String(k.kategori).slice(0, 20), margin + 3, y + 5);
    doc.text(formatKg(k.kg), margin + 42, y + 5);
    doc.text(formatRp(k.beliPerKg), margin + 66, y + 5);
    doc.text(formatRp(k.jualPerKg), margin + 96, y + 5);
    doc.text(formatRp(k.laba), margin + 128, y + 5);
    doc.text(formatPct(k.persen), margin + 160, y + 5);
    y += 7;
  });

  // --- Per penjualan (dengan harga jual saat itu)
  y += 8;
  if (y > 250) {
    doc.addPage();
    y = 18;
  }
  doc.setFontSize(11);
  doc.setFont(undefined, "bold");
  doc.setTextColor(16, 36, 27);
  doc.text("Rincian Penjualan ke Lapak", margin, y);
  y += 5;
  doc.setFillColor(30, 122, 76);
  doc.setTextColor(255, 255, 255);
  doc.rect(margin, y, 180, 7, "F");
  doc.setFontSize(8);
  doc.text("Tanggal", margin + 3, y + 5);
  doc.text("Pengepul", margin + 24, y + 5);
  doc.text("Penjualan", margin + 72, y + 5);
  doc.text("Modal", margin + 104, y + 5);
  doc.text("Laba", margin + 134, y + 5);
  doc.text("%", margin + 168, y + 5);
  y += 7;
  doc.setFont(undefined, "normal");

  data.rows.forEach((tx, i) => {
    const sum = wasteOutSummary(tx);
    const d = tx.tanggal ? new Date(tx.tanggal) : null;
    const dateStr = d ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : "-";
    const breakdown = sum.details
      .map((x) => `${x.kategori} ${formatKg(x.kg)} × ${formatRp(x.hargaJual)}/kg${x.estimasi ? " *" : ""}`)
      .join("   •   ");
    const wrapped = doc.splitTextToSize(`Harga jual: ${breakdown || "-"}`, 174);
    const rowHeight = 7 + wrapped.length * 4;

    if (y + rowHeight > 280) {
      doc.addPage();
      y = 18;
    }
    if (i % 2 === 0) {
      doc.setFillColor(247, 249, 247);
      doc.rect(margin, y, 180, rowHeight, "F");
    }
    doc.setFontSize(8);
    doc.setTextColor(45, 60, 53);
    doc.text(dateStr, margin + 3, y + 5);
    doc.text(String(tx.pengepul || tx.penerima || "-").slice(0, 24), margin + 24, y + 5);
    doc.text(formatRp(sum.nilai), margin + 72, y + 5);
    doc.text(formatRp(sum.modal), margin + 104, y + 5);
    doc.text(formatRp(sum.laba), margin + 134, y + 5);
    doc.text(formatPct(sum.persen), margin + 168, y + 5);

    doc.setFontSize(6.7);
    doc.setTextColor(100, 112, 106);
    wrapped.forEach((line, li) => {
      doc.text(line, margin + 3, y + 5 + 4.2 * (li + 1));
    });
    y += rowHeight;
  });

  if (t.adaEstimasi) {
    if (y > 278) {
      doc.addPage();
      y = 18;
    }
    doc.setFontSize(7);
    doc.setTextColor(120, 130, 125);
    doc.text("* Harga jual saat transaksi tidak tercatat; memakai harga jual kategori saat dokumen dibuat.", margin, y + 6);
  }

  doc.setTextColor(120, 130, 125);
  doc.setFontSize(7);
  doc.text("Laporan dibuat otomatis dari data penjualan sampah yang tersimpan di Firebase.", margin, 287);
  doc.save(`keuntungan-${period}.pdf`);
}

document.getElementById("btnDownloadProfit")?.addEventListener("click", downloadProfitPdf);

// ============================================================================
// View navigation
// ============================================================================

// Putar ulang animasi grafik dashboard (dipanggil saat kembali ke menu Dashboard).
function replayChartAnimations() {
  document.getElementById("lineChart")?.removeAttribute("data-sig");
  document.getElementById("donutFigure")?.removeAttribute("data-sig");
  if (dashboardChartState.days.length) setDashboardRange(dashboardChartState.range);
  if (Array.isArray(cache.flat) && cache.flat.length) renderStokDonut(cache.flat);
}

async function showView(name) {
  document
    .querySelectorAll(".view")
    .forEach((el) =>
      el.classList.remove(
        "is-active",
      ),
    );

  document
    .getElementById(
      `view-${name}`,
    )
    ?.classList.add("is-active");

  document
    .querySelectorAll(".nav-item")
    .forEach((el) =>
      el.classList.toggle(
        "is-active",
        el.dataset.view === name,
      ),
    );

  if (name === "dashboard") {
    replayChartAnimations();
  }

  if (name === "nasabah") {
    renderNasabahTable(
      cache.users,
    );
  }

  if (name === "kategori") {
    renderKategoriTable(
      cache.flat,
    );
  }

  if (name === "stok") {
    renderStokTable(
      cache.flat,
    );
    kalkulasiWasteOut();
    refreshPemilahanForm();
    renderWasteOutHistory(
      cache.flat,
    );
  }

  if (name === "keuangan") {
    renderKeuangan(
      cache.users,
      cache.flat,
    );
  }

  if (name === "keuntungan") {
    renderKeuntungan();
  }

  if (name === "raport") {
    renderRaport(
      cache.users,
      cache.flat,
    );
    renderMonthlyReportPreview();
  }

  if (name === "pengumuman") {
    renderPengumumanList();
  }
}

document.addEventListener("click", (e) => {
  const jump = e.target.closest("[data-view-jump]");
  if (jump) showView(jump.dataset.viewJump);
});

document
  .getElementById("navGroup")
  .addEventListener(
    "click",
    (e) => {
      const btn =
        e.target.closest(
          ".nav-item",
        );

      if (!btn) return;

      showView(
        btn.dataset.view,
      );
    },
  );

// ============================================================================
// Mobile nav drawer
// ============================================================================

const mobileMenuBtn = document.getElementById("mobileMenuBtn");
const sidebarEl = document.querySelector(".sidebar");
const sidebarOverlay = document.getElementById("sidebarOverlay");

function openSidebar() {
  sidebarEl?.classList.add("is-open");
  sidebarOverlay?.classList.add("is-open");
}

function closeSidebar() {
  sidebarEl?.classList.remove("is-open");
  sidebarOverlay?.classList.remove("is-open");
}

mobileMenuBtn?.addEventListener("click", () => {
  const isOpen = sidebarEl?.classList.contains("is-open");
  isOpen ? closeSidebar() : openSidebar();
});

sidebarOverlay?.addEventListener("click", closeSidebar);

// Tutup drawer otomatis begitu user pilih menu di layar sempit.
document
  .getElementById("navGroup")
  ?.addEventListener("click", (e) => {
    if (e.target.closest(".nav-item")) closeSidebar();
  });

// ============================================================================
// Cari nasabah (di halaman Nasabah, filter tabel langsung saat mengetik)
// ============================================================================

document
  .getElementById("nasabahSearch")
  ?.addEventListener("input", () => {
    renderNasabahTable(cache.users);
  });

// ============================================================================
// Pengeluaran sampah — sampah fisik keluar untuk ditimbang/dijual di luar
// ============================================================================

const wasteOutItemsEl = document.getElementById("wasteOutItems");
const wasteOutDateEl = document.getElementById("wasteOutDate");
const wasteOutReceiverEl = document.getElementById("wasteOutReceiver");
const wasteOutNoteEl = document.getElementById("wasteOutNote");
const wasteOutTotalEl = document.getElementById("wasteOutTotal");
const wasteOutModeEl = document.getElementById("wasteOutMode");
const wasteOutBoronganWrapEl = document.getElementById("wasteOutBoronganWrap");
const wasteOutBoronganTotalEl = document.getElementById("wasteOutBoronganTotal");
const wasteOutModeHintEl = document.getElementById("wasteOutModeHint");
const wasteOutStockImpactEl = document.getElementById("wasteOutStockImpact");

// Dua cara menghitung uang hasil jual:
//  - "perkg"    : tiap kategori punya harga jual/kg sendiri (default lama).
//  - "borongan" : lapak bayar SATU total untuk semua (mis. gabrukan yang
//                 disortir pengepul jadi banyak kategori). Total itu dibagi ke
//                 tiap kategori sebanding berat × harga jual standar kategori
//                 (kalau semua harga standar 0, dibagi sebanding berat saja).
function wasteOutMode() {
  return wasteOutModeEl?.value === "borongan" ? "borongan" : "perkg";
}

function wasteOutBoronganTotal() {
  const v = parseFloat(wasteOutBoronganTotalEl?.value);
  return Number.isFinite(v) ? v : NaN;
}

// Bagi `totalRp` ke tiap item. Hasilnya array bagian (Rp, belum dibulatkan)
// dengan urutan sama seperti `items`; jumlahnya selalu = totalRp.
function alokasiBorongan(items, totalRp) {
  if (!items.length) return [];
  let bobot = items.map((i) => i.berat_kg * hargaJualKategoriOf(i.kategori));
  let sum = bobot.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) {
    bobot = items.map((i) => i.berat_kg);
    sum = bobot.reduce((a, b) => a + b, 0);
  }
  return bobot.map((w) => (sum > 0 ? (totalRp * w) / sum : 0));
}

// Harga jual per kg default-nya diambil dari harga jual kategori, tapi bisa
// diubah per baris — harga lapak di hari penjualan sering beda dari harga
// standar. Nilai yang tertulis di baris inilah yang disimpan sebagai
// snapshot di riwayat.
function wasteOutRowHtml(selected = "", berat = "", harga = "") {
  const pilih = selected || cache.kategori[0]?.nama || "";
  const hargaJual = harga !== "" ? harga : pilih ? hargaJualKategoriOf(pilih) : "";
  return `<div class="multi-item-row waste-out-row">
    <select class="select-input waste-out-kategori">
      ${cache.kategori.map((k) => `<option value="${escapeHtml(k.nama)}" ${k.nama === pilih ? "selected" : ""}>${escapeHtml(k.nama)} — jual ${formatRp(hargaJualKategoriOf(k.nama))}/kg</option>`).join("")}
    </select>
    <input type="number" min="0.01" step="0.01" class="text-input waste-out-berat" value="${berat}" placeholder="Kg" />
    <div class="waste-out-harga-cell">
      <input type="number" min="0" step="1" class="text-input waste-out-harga" value="${hargaJual}" placeholder="Harga jual/kg" title="Harga jual per kg ke lapak pada transaksi ini" />
      <strong class="waste-out-dapat" style="display:none" title="Bagian uang untuk kategori ini"></strong>
    </div>
    <button type="button" class="link-btn is-danger waste-out-remove">Hapus</button>
  </div>`;
}

function resetWasteOutItems() {
  if (wasteOutItemsEl) wasteOutItemsEl.innerHTML = wasteOutRowHtml();
}

function getCurrentWasteOutItems() {
  return [...document.querySelectorAll(".waste-out-row")]
    .map((row) => {
      const hargaRaw = parseFloat(row.querySelector(".waste-out-harga")?.value);
      return {
        kategori: row.querySelector(".waste-out-kategori")?.value || "",
        berat_kg: parseFloat(row.querySelector(".waste-out-berat")?.value) || 0,
        // 0 itu sah; yang tidak sah hanya kolom kosong atau minus.
        harga_jual_per_kg: Number.isFinite(hargaRaw) ? hargaRaw : 0,
        harga_kosong: !Number.isFinite(hargaRaw),
        row, // hanya untuk UI; tidak pernah ikut disimpan ke database
      };
    })
    .filter((item) => item.kategori && item.berat_kg > 0);
}

// Item form + uang yang DITERIMA per baris (`diterima_rp`) sesuai mode.
// Mode borongan: harga_jual_per_kg diturunkan dari bagian total borongan,
// supaya semua laporan (riwayat, PDF, laba) yang membaca berat × harga/kg
// otomatis ikut benar.
function resolveWasteOutItems() {
  const items = getCurrentWasteOutItems();
  if (wasteOutMode() !== "borongan") {
    return items.map((item) => ({
      ...item,
      diterima_rp: item.berat_kg * item.harga_jual_per_kg,
    }));
  }
  const total = wasteOutBoronganTotal();
  const bagian = alokasiBorongan(items, Number.isFinite(total) ? total : 0);
  return items.map((item, idx) => ({
    ...item,
    harga_jual_per_kg: bagian[idx] / item.berat_kg,
    harga_kosong: false,
    diterima_rp: bagian[idx],
  }));
}

// Tampilan form mengikuti mode: borongan menyembunyikan kolom harga/kg dan
// menampilkan bagian uang tiap kategori sebagai gantinya.
function syncWasteOutModeUi() {
  const borongan = wasteOutMode() === "borongan";
  if (wasteOutBoronganWrapEl) wasteOutBoronganWrapEl.style.display = borongan ? "" : "none";
  if (wasteOutModeHintEl) wasteOutModeHintEl.style.display = borongan ? "" : "none";
  document.querySelectorAll(".waste-out-row").forEach((row) => {
    const harga = row.querySelector(".waste-out-harga");
    const dapat = row.querySelector(".waste-out-dapat");
    if (harga) harga.style.display = borongan ? "none" : "";
    if (dapat) dapat.style.display = borongan ? "" : "none";
  });
}

// "Sampah apa saja yang berkurang": stok sekarang -> stok sesudah dijual,
// per kategori (baris kategori yang sama dijumlahkan).
function renderWasteOutStockImpact(items) {
  if (!wasteOutStockImpactEl) return;
  const diminta = {};
  items.forEach((item) => {
    diminta[item.kategori] = (diminta[item.kategori] || 0) + item.berat_kg;
  });
  const rows = Object.entries(diminta);
  if (!rows.length) {
    wasteOutStockImpactEl.innerHTML = "Isi kategori dan berat untuk melihat stok yang akan berkurang.";
    return;
  }
  wasteOutStockImpactEl.innerHTML =
    '<strong>Stok yang akan berkurang</strong>' +
    rows
      .map(([kategori, kg]) => {
        const stok = stokTersediaKg(kategori);
        const sisa = Math.round((stok - kg) * 100) / 100;
        const kurang = sisa < 0;
        return `<div class="rincian-line"${kurang ? ' style="color:#B04A3B"' : ""}>${escapeHtml(kategori)}: ${formatKg(stok)} → <strong>${formatKg(Math.max(0, sisa))}</strong> (−${formatKg(kg)})${kurang ? ` — stok kurang ${formatKg(-sisa)}` : ""}</div>`;
      })
      .join("");
}

function kalkulasiWasteOut() {
  syncWasteOutModeUi();
  const items = resolveWasteOutItems();
  const total = items.reduce((sum, item) => sum + item.berat_kg, 0);
  if (wasteOutTotalEl) wasteOutTotalEl.textContent = formatKg(total);

  // Bagian uang per baris (hanya tampil di mode borongan).
  document.querySelectorAll(".waste-out-row .waste-out-dapat").forEach((el) => {
    el.textContent = "";
  });
  items.forEach((item) => {
    const el = item.row?.querySelector(".waste-out-dapat");
    if (el) el.textContent = `Dapat ${formatRp(item.diterima_rp)}`;
  });
  renderWasteOutStockImpact(items);

  // Pratinjau pendapatan & laba sebelum disimpan.
  const tanggal = wasteOutDateEl?.value
    ? `${wasteOutDateEl.value}T23:59:59`
    : new Date().toISOString();
  const pendapatan = items.reduce((sum, item) => sum + item.diterima_rp, 0);
  const modal = items.reduce(
    (sum, item) => sum + item.berat_kg * avgModalPerKg(item.kategori, tanggal),
    0,
  );
  const laba = pendapatan - modal;
  const revEl = document.getElementById("wasteOutRevenue");
  const profitEl = document.getElementById("wasteOutProfit");
  if (revEl) revEl.textContent = formatRp(pendapatan);
  if (profitEl) {
    profitEl.textContent = `${formatRp(laba)} (${formatPct(modal > 0 ? (laba / modal) * 100 : null)})`;
  }
  return total;
}

// Stok tersedia per kategori (sepanjang waktu) = total setoran - total yang
// sudah dikeluarkan. Dipakai untuk mencegah pengeluaran melebihi stok.
function stokTersediaKg(kategori, flat = cache.flat || [], pemilahan = cache.pemilahan || []) {
  let masuk = 0;
  let keluar = 0;
  // Pemilahan memindahkan stok: kategori sumber berkurang, kategori hasil
  // bertambah (selisihnya = residu yang memang tidak terpakai).
  pemilahan.forEach((p) => {
    if ((p.sumber_kategori || "Lainnya") === kategori) keluar += Number(p.sumber_kg) || 0;
    pemilahanHasil(p).forEach((item) => {
      if (item.kategori === kategori) masuk += item.berat_kg;
    });
  });
  flat.forEach((t) => {
    if (t.tipe === "Setor") {
      getSetorItems(t).forEach((item) => {
        if ((item.kategori || "Lainnya") === kategori) masuk += Number(item.berat_kg) || 0;
      });
    } else if (t.isWasteOut || t.tipe === "Pengeluaran Sampah") {
      getWasteOutItems(t).forEach((item) => {
        if ((item.kategori || "Lainnya") === kategori) keluar += Number(item.berat_kg) || 0;
      });
    }
  });
  return Math.round((masuk - keluar) * 100) / 100;
}

function initWasteOutForm() {
  if (!wasteOutItemsEl) return;

  const today = isoDate(new Date());
  if (wasteOutDateEl && !wasteOutDateEl.value) wasteOutDateEl.value = today;
  resetWasteOutItems();
  kalkulasiWasteOut();

  wasteOutItemsEl.addEventListener("input", kalkulasiWasteOut);
  wasteOutItemsEl.addEventListener("change", (event) => {
    // Ganti kategori -> isi ulang harga jual dengan harga jual kategori itu.
    const select = event.target.closest(".waste-out-kategori");
    if (select) {
      const hargaInput = select.closest(".waste-out-row")?.querySelector(".waste-out-harga");
      if (hargaInput) hargaInput.value = String(hargaJualKategoriOf(select.value));
    }
    kalkulasiWasteOut();
  });
  wasteOutDateEl?.addEventListener("change", kalkulasiWasteOut);
  wasteOutModeEl?.addEventListener("change", kalkulasiWasteOut);
  wasteOutBoronganTotalEl?.addEventListener("input", kalkulasiWasteOut);
  wasteOutItemsEl.addEventListener("click", (event) => {
    const removeBtn = event.target.closest(".waste-out-remove");
    if (!removeBtn) return;

    const rows = document.querySelectorAll(".waste-out-row");
    if (rows.length <= 1) {
      const weightInput = removeBtn.closest(".waste-out-row")?.querySelector(".waste-out-berat");
      if (weightInput) weightInput.value = "";
    } else {
      removeBtn.closest(".waste-out-row")?.remove();
    }
    kalkulasiWasteOut();
  });

  document.getElementById("btnTambahWasteOut")?.addEventListener("click", () => {
    wasteOutItemsEl.insertAdjacentHTML("beforeend", wasteOutRowHtml());
    kalkulasiWasteOut();
  });

  document.getElementById("btnSimpanWasteOut")?.addEventListener("click", async () => {
    const items = resolveWasteOutItems();
    const borongan = wasteOutMode() === "borongan";
    const totalBorongan = wasteOutBoronganTotal();
    const totalKg = items.reduce((sum, item) => sum + item.berat_kg, 0);
    const tanggalInput = wasteOutDateEl?.value;
    const receiver = wasteOutReceiverEl?.value.trim() || "";
    const note = wasteOutNoteEl?.value.trim() || "";

    if (!tanggalInput) {
      alert("Tanggal pengeluaran wajib diisi.");
      return;
    }
    if (!items.length || totalKg <= 0) {
      alert("Tambahkan minimal satu kategori dan berat sampah.");
      return;
    }
    if (!receiver) {
      alert("Pengepul / penerima wajib diisi.");
      return;
    }
    if (borongan) {
      if (!Number.isFinite(totalBorongan) || totalBorongan < 0) {
        alert("Isi total uang yang diterima dari pengepul. Boleh 0, tapi tidak boleh kosong atau minus.");
        return;
      }
    } else if (items.some((item) => item.harga_kosong || item.harga_jual_per_kg < 0)) {
      alert("Isi harga jual per kg untuk setiap kategori yang dikeluarkan. Boleh 0, tapi tidak boleh kosong atau minus.");
      return;
    }

    // Validasi stok: total yang dikeluarkan per kategori (baris kategori yang
    // sama dijumlahkan) tidak boleh melebihi stok yang tersedia.
    const diminta = {};
    items.forEach((item) => {
      diminta[item.kategori] = (diminta[item.kategori] || 0) + item.berat_kg;
    });
    const kurang = Object.entries(diminta)
      .map(([kategori, kg]) => ({ kategori, kg, stok: Math.max(0, stokTersediaKg(kategori)) }))
      .filter((r) => Math.round(r.kg * 100) / 100 > r.stok);
    if (kurang.length) {
      alert(
        "Stok tidak mencukupi:\n" +
          kurang
            .map((r) => `• ${r.kategori}: diminta ${formatKg(r.kg)}, stok tersedia ${formatKg(r.stok)}`)
            .join("\n"),
      );
      return;
    }

    const btn = document.getElementById("btnSimpanWasteOut");
    if (btn) btn.disabled = true;

    try {
      const key = push(ref(db, "waste_out")).key;
      if (!key) throw new Error("Gagal membuat key pengeluaran sampah.");

      // Snapshot harga SAAT penjualan: harga jual per kg yang dipakai dan
      // modal per kg (rata-rata harga beli dari nasabah). Disimpan di data
      // supaya riwayat & laporan keuntungan tidak berubah saat harga
      // kategori diubah di kemudian hari.
      const akhirHari = `${tanggalInput}T23:59:59`;
      const itemsSnapshot = items.map((item) => {
        const modalPerKg = Math.round(avgModalPerKg(item.kategori, akhirHari) * 100) / 100;
        return {
          kategori: item.kategori,
          berat_kg: item.berat_kg,
          harga_jual_per_kg: item.harga_jual_per_kg,
          modal_per_kg: modalPerKg,
          pendapatan_rp: Math.round(item.diterima_rp),
          modal_rp: Math.round(item.berat_kg * modalPerKg),
        };
      });
      if (borongan && itemsSnapshot.length) {
        // Pembulatan per kategori bisa membuat jumlahnya meleset beberapa
        // rupiah dari total yang benar-benar diterima; selisihnya ditaruh di
        // baris terbesar supaya jumlah pendapatan persis = total borongan.
        const selisih =
          Math.round(totalBorongan) - itemsSnapshot.reduce((s, i) => s + i.pendapatan_rp, 0);
        if (selisih !== 0) {
          const terbesar = itemsSnapshot.reduce((a, b) => (b.pendapatan_rp > a.pendapatan_rp ? b : a));
          terbesar.pendapatan_rp += selisih;
        }
      }
      const pendapatanRp = itemsSnapshot.reduce((sum, i) => sum + i.pendapatan_rp, 0);
      const modalRp = itemsSnapshot.reduce((sum, i) => sum + i.modal_rp, 0);

      // total_rp sengaja tetap 0: field ini dibaca perhitungan saldo/arus
      // kas nasabah, dan uang hasil jual ke lapak bukan saldo nasabah.
      const txn = {
        tipe: "Pengeluaran Sampah",
        tanggal: new Date(`${tanggalInput}T12:00:00`).toISOString(),
        pengepul: receiver,
        catatan: note,
        items: itemsSnapshot,
        berat_kg: totalKg,
        total_rp: 0,
        mode_harga: borongan ? "borongan" : "per_kg",
        ...(borongan ? { total_borongan_rp: Math.round(totalBorongan) } : {}),
        pendapatan_rp: pendapatanRp,
        modal_rp: modalRp,
        laba_rp: pendapatanRp - modalRp,
        admin_pencatat: "Admin Sekolah",
      };

      await dualUpdate({ [`waste_out/${key}`]: txn });

      alert("Pengeluaran sampah berhasil dicatat!");
      if (wasteOutReceiverEl) wasteOutReceiverEl.value = "";
      if (wasteOutNoteEl) wasteOutNoteEl.value = "";
      if (wasteOutDateEl) wasteOutDateEl.value = isoDate(new Date());
      if (wasteOutBoronganTotalEl) wasteOutBoronganTotalEl.value = "";
      resetWasteOutItems();
      kalkulasiWasteOut();
      await loadDashboard();
      renderStokTable(cache.flat);
      renderWasteOutHistory(cache.flat);
      setStokTab("stok"); // langsung lihat stok yang sudah berkurang
    } catch (err) {
      console.error(err);
      alert("Gagal menyimpan pengeluaran sampah. Cek koneksi atau rules Firebase.");
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

initWasteOutForm();

// ============================================================================
// Pemilahan sampah
//
// Memilah sampah campur (mis. "Gabrukan") menjadi beberapa kategori:
// stok kategori sumber berkurang sebanyak berat yang dipilah, stok tiap
// kategori hasil bertambah. Selisih (sumber - total hasil) dicatat sebagai
// residu = tidak terpakai/susut, tidak masuk stok mana pun.
//
// Tidak ada uang yang berpindah (bukan penjualan, bukan saldo nasabah).
// Modal sumber dibawa ke hasil pilahan supaya laba penjualan tetap akurat.
// ============================================================================

const pilahEl = (id) => document.getElementById(id);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function pilahOptionsHtml(selected, withStok) {
  return cache.kategori
    .map(
      (k) =>
        `<option value="${escapeHtml(k.nama)}" ${k.nama === selected ? "selected" : ""}>${escapeHtml(k.nama)}${
          withStok ? ` — stok ${formatKg(Math.max(0, stokTersediaKg(k.nama)))}` : ""
        }</option>`,
    )
    .join("");
}

function pilahRowHtml(selected = "", berat = "") {
  const sumber = pilahEl("pilahSumber")?.value;
  const pilih =
    selected || cache.kategori.find((k) => k.nama !== sumber)?.nama || cache.kategori[0]?.nama || "";
  return `<div class="multi-item-row pilah-row">
    <select class="select-input pilah-kategori">${pilahOptionsHtml(pilih, false)}</select>
    <input type="number" min="0.01" step="0.01" class="text-input pilah-berat" value="${berat}" placeholder="Kg hasil" />
    <button type="button" class="link-btn is-danger pilah-remove">Hapus</button>
  </div>`;
}

function resetPilahItems() {
  const el = pilahEl("pilahItems");
  if (el) el.innerHTML = pilahRowHtml();
}

// Dipanggil tiap data dimuat ulang: isi ulang pilihan kategori + stok tanpa
// menghapus apa yang sedang diketik admin.
function refreshPemilahanForm() {
  const sumberEl = pilahEl("pilahSumber");
  if (!sumberEl) return;
  const prev = sumberEl.value;
  const gabrukan = cache.kategori.find((k) => /gabruk|campur/i.test(k.nama))?.nama;
  const pilih = cache.kategori.some((k) => k.nama === prev)
    ? prev
    : gabrukan || cache.kategori[0]?.nama || "";
  sumberEl.innerHTML = pilahOptionsHtml(pilih, true);

  document.querySelectorAll(".pilah-row .pilah-kategori").forEach((sel) => {
    const v = sel.value;
    sel.innerHTML = pilahOptionsHtml(v, false);
    if ([...sel.options].some((o) => o.value === v)) sel.value = v;
  });
  if (!document.querySelector(".pilah-row")) resetPilahItems();
  kalkulasiPilah();
  renderPemilahanHistory();
}

function getPilahInput() {
  const sumber = pilahEl("pilahSumber")?.value || "";
  const sumberKg = round2(parseFloat(pilahEl("pilahSumberKg")?.value));

  // Baris dengan kategori sama dijumlahkan jadi satu.
  const gabung = new Map();
  document.querySelectorAll(".pilah-row").forEach((row) => {
    const kategori = row.querySelector(".pilah-kategori")?.value || "";
    const kg = parseFloat(row.querySelector(".pilah-berat")?.value) || 0;
    if (kategori && kg > 0) gabung.set(kategori, (gabung.get(kategori) || 0) + kg);
  });
  const hasil = [...gabung].map(([kategori, kg]) => ({ kategori, berat_kg: round2(kg) }));
  const totalHasil = round2(hasil.reduce((s, i) => s + i.berat_kg, 0));
  const residu = round2(sumberKg - totalHasil);
  const stok = stokTersediaKg(sumber);

  const errors = [];
  if (sumberKg > 0 && sumberKg > stok + 0.001) {
    errors.push(`Stok ${sumber} hanya ${formatKg(stok)}, tidak cukup untuk dipilah ${formatKg(sumberKg)}.`);
  }
  if (hasil.some((h) => h.kategori === sumber)) {
    errors.push(`Kategori hasil tidak boleh sama dengan sampah yang dipilah (${sumber}).`);
  }
  if (sumberKg > 0 && residu < -0.001) {
    errors.push(`Total hasil (${formatKg(totalHasil)}) melebihi berat yang dipilah (${formatKg(sumberKg)}).`);
  }
  return { sumber, sumberKg, hasil, totalHasil, residu, stok, errors };
}

function kalkulasiPilah() {
  const d = getPilahInput();
  const infoEl = pilahEl("pilahStokInfo");
  if (infoEl) infoEl.textContent = d.sumber ? `Stok ${d.sumber} saat ini: ${formatKg(d.stok)}` : "";
  const totalEl = pilahEl("pilahTotalHasil");
  if (totalEl) totalEl.textContent = formatKg(d.totalHasil);
  const residuEl = pilahEl("pilahResidu");
  if (residuEl) residuEl.textContent = formatKg(Math.max(0, d.residu));

  const impactEl = pilahEl("pilahImpact");
  if (!impactEl) return;
  if (!(d.sumberKg > 0) && !d.hasil.length) {
    impactEl.innerHTML = "Isi berat yang dipilah dan hasil pilahannya untuk melihat perubahan stok.";
    return;
  }
  const baris = [];
  if (d.sumberKg > 0) {
    baris.push(
      `<div class="rincian-line">${escapeHtml(d.sumber)}: ${formatKg(d.stok)} → <strong>${formatKg(Math.max(0, d.stok - d.sumberKg))}</strong> (−${formatKg(d.sumberKg)})</div>`,
    );
  }
  d.hasil.forEach((h) => {
    const stokK = stokTersediaKg(h.kategori);
    baris.push(
      `<div class="rincian-line">${escapeHtml(h.kategori)}: ${formatKg(stokK)} → <strong>${formatKg(stokK + h.berat_kg)}</strong> (+${formatKg(h.berat_kg)})</div>`,
    );
  });
  if (d.sumberKg > 0 && d.residu > 0.001) {
    baris.push(`<div class="rincian-line">Residu / tidak terpakai: ${formatKg(d.residu)} (tidak masuk stok)</div>`);
  }
  d.errors.forEach((e) => baris.push(`<div style="color:#B04A3B">${escapeHtml(e)}</div>`));
  impactEl.innerHTML = "<strong>Perubahan stok</strong>" + baris.join("");
}

function pemilahanRowHtml(tx) {
  const d = tx.tanggal ? new Date(tx.tanggal) : null;
  const dateStr = d ? `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}` : "-";
  const hasil = pemilahanHasil(tx);
  const residu = Number(tx.residu_kg) || 0;
  return `
    <tr>
      <td>${dateStr}</td>
      <td><div class="rincian-line">${escapeHtml(tx.sumber_kategori || "-")} <strong>${formatKg(Number(tx.sumber_kg) || 0)}</strong></div></td>
      <td>${hasil.map((h) => `<div class="rincian-line">${escapeHtml(h.kategori)} ${formatKg(h.berat_kg)}</div>`).join("") || "-"}</td>
      <td>${residu > 0 ? formatKg(residu) : "-"}</td>
      <td>${escapeHtml(tx.catatan || "-")}</td>
      <td class="table-actions"><button class="link-btn is-danger" data-delete-pemilahan="${escapeHtml(tx.txId)}">Hapus</button></td>
    </tr>
  `;
}

function renderPemilahanHistory() {
  if (!pilahEl("tablePemilahanHistory")) return;
  const rows = cache.pemilahan || [];
  renderPaged({
    id: "tablePemilahanHistory",
    rows,
    rowHtml: pemilahanRowHtml,
    empty: `<tr class="loading-row"><td colspan="6">Belum ada pemilahan tercatat.</td></tr>`,
  });
  const summaryEl = pilahEl("pemilahanHistorySummary");
  if (summaryEl) {
    const total = rows.reduce((s, tx) => s + (Number(tx.sumber_kg) || 0), 0);
    summaryEl.textContent = rows.length
      ? `${rows.length} catatan pemilahan • total ${formatKg(total)} sudah dipilah sepanjang waktu.`
      : "Belum ada pemilahan tercatat.";
  }
}

function initPemilahanForm() {
  if (!pilahEl("pilahItems")) return;
  const dateEl = pilahEl("pilahDate");
  if (dateEl && !dateEl.value) dateEl.value = isoDate(new Date());

  ["pilahSumber", "pilahSumberKg"].forEach((id) => {
    pilahEl(id)?.addEventListener("input", kalkulasiPilah);
    pilahEl(id)?.addEventListener("change", kalkulasiPilah);
  });
  pilahEl("pilahItems").addEventListener("input", kalkulasiPilah);
  pilahEl("pilahItems").addEventListener("change", kalkulasiPilah);
  pilahEl("pilahItems").addEventListener("click", (e) => {
    if (!e.target.closest(".pilah-remove")) return;
    e.target.closest(".pilah-row")?.remove();
    if (!document.querySelector(".pilah-row")) resetPilahItems();
    kalkulasiPilah();
  });
  pilahEl("btnTambahPilah")?.addEventListener("click", () => {
    pilahEl("pilahItems").insertAdjacentHTML("beforeend", pilahRowHtml());
    kalkulasiPilah();
  });
  // "Pakai semua stok": isi berat dengan seluruh stok kategori sumber.
  pilahEl("btnPilahSemua")?.addEventListener("click", () => {
    const stok = stokTersediaKg(pilahEl("pilahSumber")?.value || "");
    if (pilahEl("pilahSumberKg")) pilahEl("pilahSumberKg").value = stok > 0 ? stok : "";
    kalkulasiPilah();
  });

  pilahEl("btnSimpanPilah")?.addEventListener("click", async () => {
    const d = getPilahInput();
    const tanggal = pilahEl("pilahDate")?.value;
    if (!tanggal) return alert("Pilih tanggal pemilahan.");
    if (!d.sumber) return alert("Pilih sampah yang dipilah.");
    if (!(d.sumberKg > 0)) return alert("Isi berat sampah yang dipilah.");
    if (!d.hasil.length) return alert("Isi minimal satu kategori hasil pilahan beserta beratnya.");
    if (d.errors.length) return alert(d.errors.join("\n"));

    const btn = pilahEl("btnSimpanPilah");
    if (btn) btn.disabled = true;
    try {
      const key = push(ref(db, "waste_out")).key;
      if (!key) throw new Error("Gagal membuat key pemilahan.");

      // Modal sumber (rata-rata harga beli) dibagi rata per kg hasil, jadi
      // residu ikut ditanggung hasil yang terpakai. Disimpan di tiap item
      // hasil; avgModalPerKg membacanya untuk laba penjualan berikutnya.
      const modalSumberPerKg = avgModalPerKg(d.sumber, `${tanggal}T23:59:59`);
      const modalSumberRp = d.sumberKg * modalSumberPerKg;
      const modalPerKgHasil = d.totalHasil > 0 ? modalSumberRp / d.totalHasil : 0;

      const txn = {
        tipe: "Pemilahan",
        tanggal: new Date(`${tanggal}T12:00:00`).toISOString(),
        catatan: pilahEl("pilahNote")?.value.trim() || "",
        sumber_kategori: d.sumber,
        sumber_kg: d.sumberKg,
        hasil: d.hasil.map((h) => ({
          kategori: h.kategori,
          berat_kg: h.berat_kg,
          modal_per_kg: Math.round(modalPerKgHasil * 100) / 100,
        })),
        residu_kg: Math.max(0, d.residu),
        berat_kg: d.sumberKg,
        // total_rp tetap 0: tidak ada uang yang berpindah.
        total_rp: 0,
        modal_rp: Math.round(modalSumberRp),
        admin_pencatat: "Admin Sekolah",
      };

      await dualUpdate({ [`waste_out/${key}`]: txn });

      alert("Pemilahan berhasil dicatat! Stok sudah diperbarui.");
      if (pilahEl("pilahSumberKg")) pilahEl("pilahSumberKg").value = "";
      if (pilahEl("pilahNote")) pilahEl("pilahNote").value = "";
      if (dateEl) dateEl.value = isoDate(new Date());
      await loadDashboard();
      resetPilahItems();
      kalkulasiPilah();
      renderStokTable(cache.flat);
      renderPemilahanHistory();
      setStokTab("stok"); // langsung lihat stok yang sudah berubah
    } catch (err) {
      console.error(err);
      alert("Gagal menyimpan pemilahan. Cek koneksi atau rules Firebase.");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  pilahEl("tablePemilahanHistory")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-delete-pemilahan]");
    if (!btn) return;
    const txId = btn.dataset.deletePemilahan;
    const tx = (cache.pemilahan || []).find((p) => p.txId === txId);
    if (!tx) return;

    // Menghapus pemilahan menarik kembali stok hasil pilahan. Kalau hasilnya
    // sudah terlanjur dijual, stok kategori itu akan minus — tolak.
    const sisa = cache.pemilahan.filter((p) => p.txId !== txId);
    const bermasalah = pemilahanHasil(tx).filter(
      (h) => stokTersediaKg(h.kategori, cache.flat, sisa) < -0.001,
    );
    if (bermasalah.length) {
      alert(
        `Pemilahan ini tidak bisa dihapus karena hasil pilahan ${bermasalah.map((h) => h.kategori).join(", ")} sudah dijual/dikeluarkan sebagian. Hapus dulu catatan pengeluarannya.`,
      );
      return;
    }
    if (!confirm("Hapus catatan pemilahan ini? Stok akan kembali seperti sebelum dipilah.")) return;

    try {
      await dualUpdate({ [`waste_out/${txId}`]: null });
      await loadDashboard();
      renderStokTable(cache.flat);
      renderPemilahanHistory();
    } catch (err) {
      console.error(err);
      alert("Gagal menghapus catatan pemilahan. Cek koneksi atau rules Firebase.");
    }
  });
}

initPemilahanForm();

// ============================================================================
// Tab menu Stok Sampah: Stok | Pilah | Jual | Riwayat
// Hanya mengatur panel mana yang tampil; form dan logikanya tidak berubah.
// ============================================================================

let stokTabAktif = "stok";

function setStokTab(name) {
  const tabs = ["stok", "pilah", "jual", "riwayat"];
  stokTabAktif = tabs.includes(name) ? name : "stok";

  document.querySelectorAll("[data-stok-tab]").forEach((el) => {
    el.classList.toggle("is-hidden-tab", el.dataset.stokTab !== stokTabAktif);
  });
  document.querySelectorAll("#stokTabs [data-stok-go]").forEach((btn) => {
    const aktif = btn.dataset.stokGo === stokTabAktif;
    btn.classList.toggle("is-active", aktif);
    btn.setAttribute("aria-selected", aktif ? "true" : "false");
  });

  // Segarkan isi tab yang baru dibuka supaya stok/riwayat selalu terbaru.
  if (stokTabAktif === "stok") renderStokTable(cache.flat);
  if (stokTabAktif === "pilah") refreshPemilahanForm();
  if (stokTabAktif === "jual") kalkulasiWasteOut();
  if (stokTabAktif === "riwayat") {
    renderWasteOutHistory(cache.flat);
    renderPemilahanHistory();
  }
}

document.getElementById("stokTabs")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-stok-go]");
  if (btn) setStokTab(btn.dataset.stokGo);
});

// ============================================================================
// Transaksi
// ============================================================================

let currentUID = null;
let currentNasabahData = null;
let finalAmount = 0;
let html5QrcodeScanner = null;
const inputId =
  document.getElementById(
    "inputId",
  );

const txtNama =
  document.getElementById(
    "txtNama",
  );

const txtSaldo =
  document.getElementById(
    "txtSaldo",
  );

const divProfil =
  document.getElementById(
    "profilNasabah",
  );

const divForm =
  document.getElementById(
    "formTransaksi",
  );

const txEmptyNote =
  document.getElementById(
    "txEmptyNote",
  );

const jenisTx =
  document.getElementById(
    "jenisTx",
  );

const kategoriSelect = document.getElementById("kategori");
const wrapperSampah = document.getElementById("wrapperSampah");
const setorItemsEl = document.getElementById("setorItems");
const inputJumlah = document.getElementById("inputJumlah");
const txtTotal = document.getElementById("txtTotal");
const labelInput = document.getElementById("labelInput");
const inputPinTarik = document.getElementById("inputPinTarik");
const labelPinTarik = document.getElementById("labelPinTarik");
const readerEl = document.getElementById("reader");
// Jenis transaksi: SATU pilihan saja (toggle Setor/Tarik di panel "Detail
// Transaksi"). Nilainya disimpan di <select id="jenisTx"> yang disembunyikan,
// jadi semua logika lain (hitung total, simpan, validasi PIN) tetap membaca
// satu sumber yang sama. Scan QR / cari manual tidak mengubah pilihan ini.
const jenisToggleButtons = document.querySelectorAll("#jenisToggle .scan-toggle-btn");
const jenisHintEl = document.getElementById("jenisHint");
const txtTotalLabel = document.getElementById("txtTotalLabel");
const btnProsesEl = document.getElementById("btnProses");

const JENIS_UI = {
  Setor: {
    hint: "Nasabah menyetor sampah — saldo bertambah sesuai harga beli tiap kategori.",
    total: "Total Setoran",
    submit: "Simpan Setoran",
  },
  Tarik: {
    hint: "Nasabah menarik uang — saldo berkurang dan wajib verifikasi PIN 6 digit.",
    total: "Total Penarikan",
    submit: "Simpan Penarikan",
  },
};

function syncJenisUI() {
  const jenis = jenisTx.value === "Tarik" ? "Tarik" : "Setor";
  jenisToggleButtons.forEach((btn) => {
    const active = btn.dataset.jenis === jenis;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
  });
  if (jenisHintEl) jenisHintEl.textContent = JENIS_UI[jenis].hint;
  if (txtTotalLabel) txtTotalLabel.textContent = JENIS_UI[jenis].total;
  if (btnProsesEl) btnProsesEl.textContent = JENIS_UI[jenis].submit;
}

jenisToggleButtons.forEach((btn) =>
  btn.addEventListener("click", () => {
    if (jenisTx.value === btn.dataset.jenis) return;
    jenisTx.value = btn.dataset.jenis;
    jenisTx.dispatchEvent(new Event("change"));
  }),
);

// ============================================================================
// Cari nasabah
// ============================================================================

async function cariNasabah(uid) {
  try {
    const snapshot = await dualGet(`users/${uid}`);
    if (!snapshot.exists()) {
      alert("Nasabah tidak ditemukan!");
      return;
    }

    currentUID = uid;
    currentNasabahData = snapshot.val();
    txtNama.textContent = `${currentNasabahData.nama} (${currentNasabahData.kelas || ""})`;
    txtSaldo.textContent = formatRp(currentNasabahData.saldo_terakhir || 0);
    const txtPinEl = document.getElementById("txtPin");
    if (txtPinEl) {
      txtPinEl.textContent = currentNasabahData.pin
        ? "Sudah diatur"
        : "Belum diatur";
    }
    if (inputPinTarik) inputPinTarik.value = "";
    divProfil.classList.remove("is-hidden", "hidden");
    divForm.classList.remove("is-hidden", "hidden");
    txEmptyNote.classList.add("hidden");

    if (html5QrcodeScanner) {
      try { await html5QrcodeScanner.clear(); } catch (err) { console.warn("QR scanner clear gagal:", err); }
      html5QrcodeScanner = null;
      readerEl.classList.add("is-hidden");
    }
    kalkulasi();

    // Sinkronkan cache transaksi & saldo nasabah ini supaya riwayat serta
    // saldo yang ditampilkan selalu terbaru setelah tambah/edit/hapus.
    if (cache.users) cache.users[uid] = currentNasabahData;
    if (!cache.transactions) cache.transactions = {};
    const txSnap = await dualGet(`transactions/${uid}`);
    cache.transactions[uid] = txSnap.exists() ? txSnap.val() : {};
    renderRiwayatNasabah(uid);
  } catch (err) {
    console.error(err);
    alert("Gagal koneksi ke database. Pastikan rules database sudah benar.");
  }
}

// Kosongkan nasabah yang sedang dipilih supaya form siap untuk transaksi
// berikutnya (dipanggil setelah transaksi berhasil dicatat).
function resetNasabahTerpilih() {
  currentUID = null;
  currentNasabahData = null;
  inputId.value = "";
  txtNama.textContent = "-";
  txtSaldo.textContent = formatRp(0);
  const txtPinEl = document.getElementById("txtPin");
  if (txtPinEl) txtPinEl.textContent = "-";
  inputJumlah.value = "";
  if (inputPinTarik) inputPinTarik.value = "";
  resetSetorItems();
  kalkulasi();
  divProfil.classList.add("is-hidden");
  divForm.classList.add("hidden");
  txEmptyNote.classList.remove("hidden");
  document.getElementById("riwayatNasabahPanel")?.classList.add("hidden");
  if (html5QrcodeScanner) {
    try { html5QrcodeScanner.clear(); } catch (_) {}
    html5QrcodeScanner = null;
    readerEl?.classList.add("is-hidden");
  }
  inputId.focus();
}

// Tombol Batal: kosongkan nasabah & isian tanpa mencatat transaksi.
document.getElementById("btnBatalTransaksi")?.addEventListener("click", resetNasabahTerpilih);

document.getElementById("btnCari")?.addEventListener("click", () => {
  const uid = inputId.value.trim();
  if (uid) cariNasabah(uid);
});

document.getElementById("btnUbahPin")?.addEventListener("click", () => {
  if (!currentUID) return;
  resetPinNasabah(currentUID);
});

// ============================================================================
// QR Scanner
// ============================================================================

document.getElementById("btnScan")?.addEventListener("click", () => {
  if (typeof Html5QrcodeScanner === "undefined") {
    alert("Scanner QR belum siap. Pastikan koneksi internet aktif lalu coba lagi.");
    return;
  }

  if (html5QrcodeScanner) {
    try { html5QrcodeScanner.clear(); } catch (_) {}
    html5QrcodeScanner = null;
  }

  readerEl.classList.remove("is-hidden", "hidden");
  html5QrcodeScanner = new Html5QrcodeScanner("reader", {
    fps: 10,
    qrbox: 250,
    rememberLastUsedCamera: true,
    supportedScanTypes: [Html5QrcodeScanType.SCAN_TYPE_CAMERA]
  });

  html5QrcodeScanner.render(
    (decodedText) => {
      inputId.value = decodedText.trim();
      cariNasabah(decodedText.trim());
    },
    (errorMessage) => {
      // Error scan per-frame normal; tidak perlu ditampilkan ke user.
    }
  );
});

function kategoriRowHtml(selected = "", berat = "") {
  return `<div class="multi-item-row tx-item-row">
    <select class="select-input tx-kategori">
      ${cache.kategori.map((k) => `<option value="${escapeHtml(k.nama)}" ${k.nama === selected ? "selected" : ""}>${escapeHtml(k.nama)} — ${formatRp(k.harga)}/kg</option>`).join("")}
    </select>
    <input type="number" min="0.01" step="0.01" class="text-input tx-berat" value="${berat}" placeholder="Kg" />
    <button type="button" class="link-btn is-danger tx-remove-item" aria-label="Hapus kategori">Hapus</button>
  </div>`;
}

function resetSetorItems() {
  if (setorItemsEl) setorItemsEl.innerHTML = kategoriRowHtml();
}

function getCurrentSetorItems() {
  return [...setorItemsEl.querySelectorAll(".tx-item-row")].map((row) => {
    const kategori = row.querySelector(".tx-kategori")?.value || "";
    const berat = parseFloat(row.querySelector(".tx-berat")?.value) || 0;
    const harga = hargaKategoriOf(kategori);
    return { kategori, berat_kg: berat, harga_per_kg: harga, total_rp: berat * harga };
  }).filter((item) => item.kategori && item.berat_kg > 0);
}

function kalkulasi() {
  if (jenisTx.value === "Setor") {
    const total = totalNilaiItems(getCurrentSetorItems());
    finalAmount = total;
    txtTotal.textContent = formatRp(total);
    return;
  }
  finalAmount = parseFloat(inputJumlah.value) || 0;
  txtTotal.textContent = formatRp(finalAmount);
}

setorItemsEl?.addEventListener("input", kalkulasi);
setorItemsEl?.addEventListener("change", kalkulasi);
setorItemsEl?.addEventListener("click", (e) => {
  const removeBtn = e.target.closest(".tx-remove-item");
  if (!removeBtn) return;
  const rows = document.querySelectorAll(".tx-item-row");
  if (rows.length <= 1) {
    const weightInput = removeBtn.closest(".tx-item-row")?.querySelector(".tx-berat");
    if (weightInput) weightInput.value = "";
  } else {
    removeBtn.closest(".tx-item-row")?.remove();
  }
  kalkulasi();
});

document.getElementById("btnTambahJenisSampah")?.addEventListener("click", () => {
  setorItemsEl.insertAdjacentHTML("beforeend", kategoriRowHtml());
});

inputJumlah.addEventListener("input", kalkulasi);
syncJenisUI();
jenisTx.addEventListener("change", (e) => {
  const isSetor = e.target.value === "Setor";
  syncJenisUI();
  wrapperSampah.style.display = isSetor ? "block" : "none";
  inputJumlah.style.display = isSetor ? "none" : "block";
  labelInput.style.display = isSetor ? "none" : "block";
  if (labelPinTarik) labelPinTarik.style.display = isSetor ? "none" : "block";
  if (inputPinTarik) inputPinTarik.style.display = isSetor ? "none" : "block";
  if (isSetor) {
    resetSetorItems();
  } else {
    inputJumlah.value = "";
  }
  if (inputPinTarik) inputPinTarik.value = "";
  kalkulasi();
});

// ============================================================================
// Proses transaksi
// ============================================================================

document
  .getElementById("btnProses")
  .addEventListener(
    "click",
    async () => {
      const isSetor =
        jenisTx.value ===
        "Setor";

      // Setoran boleh bernilai Rp 0 (kategori berharga 0). Penarikan tetap
      // harus lebih dari 0.
      if (
        !currentUID ||
        (!isSetor && finalAmount <= 0)
      ) {
        alert(
          "Data tidak valid / nominal 0",
        );

        return;
      }

      const saldoSekarang =
        currentNasabahData
          .saldo_terakhir || 0;

      if (
        !isSetor &&
        finalAmount >
          saldoSekarang
      ) {
        alert(
          "Saldo nasabah tidak mencukupi!",
        );

        return;
      }

      // Penarikan saldo wajib diverifikasi pakai PIN nasabah (kalau
      // sudah diatur) supaya orang lain yang cuma pegang kartu/UID gak
      // bisa asal narik saldo.
      if (!isSetor) {
        const pinNasabah = currentNasabahData.pin;
        const pinInput = (inputPinTarik?.value || "").trim();
        if (pinNasabah) {
          if (!isValidPin(pinInput)) {
            alert("Masukkan PIN 6 digit nasabah untuk memproses penarikan.");
            return;
          }
          if (pinInput !== pinNasabah) {
            alert("PIN salah. Penarikan dibatalkan.");
            return;
          }
        } else if (
          !confirm(
            "Nasabah ini belum punya PIN transaksi. Lanjutkan penarikan tanpa verifikasi PIN?",
          )
        ) {
          return;
        }
      }

      const saldoBaru =
        isSetor
          ? saldoSekarang +
            finalAmount
          : saldoSekarang -
            finalAmount;

      const txnData = {
        tipe: jenisTx.value,
        total_rp: finalAmount,
        tanggal: new Date().toISOString(),
        admin_pencatat: "Admin Sekolah",
      };

      if (isSetor) {
        const items = getCurrentSetorItems();
        if (!items.length) {
          alert("Tambahkan minimal satu kategori dan berat sampah.");
          return;
        }
        if (
          finalAmount <= 0 &&
          !confirm("Total setoran Rp 0 karena harga kategori 0. Tetap catat setoran ini?")
        ) {
          return;
        }
        txnData.items = items;
        // Tetap simpan field lama untuk kompatibilitas data/transaksi lama.
        txnData.kategori = items.length === 1 ? items[0].kategori : "Multi-kategori";
        txnData.berat_kg = items.reduce((sum, item) => sum + item.berat_kg, 0);
      }

      try {
        const newTxnKey =
          push(
            child(
              ref(db),
              `transactions/${currentUID}`,
            ),
          ).key;

        if (!newTxnKey) {
          throw new Error(
            "Gagal membuat key transaksi.",
          );
        }

        const updates = {};

        updates[
          `users/${currentUID}/saldo_terakhir`
        ] = saldoBaru;

        updates[
          `transactions/${currentUID}/${newTxnKey}`
        ] = txnData;

        await dualUpdate(updates,
        );

        alert(
          "Transaksi berhasil dicatat!",
        );

        // Transaksi sudah masuk: kosongkan form supaya siap untuk nasabah
        // berikutnya (jangan muat ulang nasabah yang sama).
        resetNasabahTerpilih();

        try {
          await loadDashboard();
        } catch (err) {
          console.warn("Transaksi tersimpan, tapi gagal memuat ulang dashboard:", err);
        }
      } catch (err) {
        console.error(err);

        alert(
          "Gagal memproses transaksi! Cek koneksi atau rules database.",
        );
      }
    },
  );

// ============================================================================
// Riwayat transaksi nasabah (edit & hapus)
// ----------------------------------------------------------------------------
// Ditampilkan di bawah form "Proses Transaksi", setelah admin cari/scan
// seorang nasabah. Dipisah dari "Riwayat Pengeluaran Sampah" karena tiap
// transaksi di sini punya efek ke saldo_terakhir nasabah, jadi edit/hapus
// wajib ikut menyesuaikan saldo — bukan cuma hapus/ubah datanya saja.
// ============================================================================

const riwayatNasabahPanel = document.getElementById("riwayatNasabahPanel");
const tableRiwayatNasabah = document.getElementById("tableRiwayatNasabah");

// Dampak sebuah transaksi terhadap saldo_terakhir nasabah saat dicatat:
// Setor menambah saldo, Tarik mengurangi saldo. Dipakai untuk membalikkan
// efek lama (saat edit/hapus) sebelum menerapkan efek yang baru.
function saldoEffectOf(tx) {
  const amount = Number(tx.total_rp) || 0;
  return tx.tipe === "Setor" ? amount : -amount;
}

function riwayatNasabahRowHtml(tx) {
  const isSetor = tx.tipe === "Setor";

  const date = tx.tanggal ? new Date(tx.tanggal) : null;
  const dateStr = date
    ? `${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}`
    : "-";

  const rincian = isSetor
    ? getSetorItems(tx)
        .map((item) => `${escapeHtml(item.kategori || "-")} ${formatKg(Number(item.berat_kg) || 0)}`)
        .join(", ") || "-"
    : "Penarikan saldo";

  return `
    <tr>
      <td>${dateStr}</td>
      <td>${isSetor ? "Setor" : "Tarik"}</td>
      <td>${rincian}</td>
      <td class="tx-amount ${isSetor ? "is-in" : "is-out"}">${isSetor ? "+" : "-"} ${formatRp(tx.total_rp)}</td>
      <td class="table-actions">
        <button class="link-btn" data-edit-tx="${tx.txId}">Edit</button>
        <button class="link-btn is-danger" data-delete-tx="${tx.txId}">Hapus</button>
      </td>
    </tr>
  `;
}

function renderRiwayatNasabah(uid) {
  const txMap = cache.transactions?.[uid] || {};

  const rows = Object.entries(txMap)
    .map(([txId, tx]) => ({ ...tx, uid, txId }))
    .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));

  renderPaged({
    id: "tableRiwayatNasabah",
    rows,
    resetKey: uid,
    rowHtml: riwayatNasabahRowHtml,
    empty: `<tr class="loading-row"><td colspan="5">Belum ada transaksi untuk nasabah ini.</td></tr>`,
  });

  riwayatNasabahPanel?.classList.remove("hidden");
}

// ----------------------------------------------------------------------------
// Hapus transaksi
// ----------------------------------------------------------------------------

async function hapusTransaksiNasabah(uid, txId) {
  const tx = cache.transactions?.[uid]?.[txId];
  if (!tx) return;

  const user = cache.users?.[uid];
  const saldoSekarang = user?.saldo_terakhir || 0;
  const saldoBaru = saldoSekarang - saldoEffectOf(tx);

  let confirmMsg = `Hapus transaksi ${tx.tipe === "Setor" ? "setor" : "tarik"} sebesar ${formatRp(tx.total_rp)} ini? Saldo nasabah akan disesuaikan otomatis.`;
  if (saldoBaru < 0) {
    confirmMsg += `\n\nPerhatian: setelah dihapus, saldo nasabah akan menjadi minus (${formatRp(saldoBaru)}). Lanjutkan?`;
  }
  if (!confirm(confirmMsg)) return;

  try {
    const updates = {};
    updates[`users/${uid}/saldo_terakhir`] = saldoBaru;
    updates[`transactions/${uid}/${txId}`] = null;

    await dualUpdate(updates);

    if (currentUID === uid) await cariNasabah(uid);
    await loadDashboard();
  } catch (err) {
    console.error(err);
    alert("Gagal menghapus transaksi. Cek koneksi atau rules Firebase.");
  }
}

tableRiwayatNasabah?.addEventListener("click", (e) => {
  const deleteBtn = e.target.closest("[data-delete-tx]");
  const editBtn = e.target.closest("[data-edit-tx]");

  if (deleteBtn) {
    hapusTransaksiNasabah(currentUID, deleteBtn.dataset.deleteTx);
    return;
  }

  if (editBtn) {
    openEditTxModal(currentUID, editBtn.dataset.editTx);
  }
});

// ----------------------------------------------------------------------------
// Edit transaksi (modal)
// ----------------------------------------------------------------------------

const editTxModal = document.getElementById("editTxModal");
const editTxTanggal = document.getElementById("editTxTanggal");
const editTxJenis = document.getElementById("editTxJenis");
const editWrapperSampah = document.getElementById("editWrapperSampah");
const editSetorItemsEl = document.getElementById("editSetorItems");
const editInputJumlah = document.getElementById("editInputJumlah");
const editLabelInput = document.getElementById("editLabelInput");
const editTxtTotal = document.getElementById("editTxtTotal");
const editTxError = document.getElementById("editTxError");

let editingUID = null;
let editingTxId = null;
let editingFinalAmount = 0;

function resetEditSetorItems(items) {
  if (!items || !items.length) {
    editSetorItemsEl.innerHTML = kategoriRowHtml();
    return;
  }
  editSetorItemsEl.innerHTML = items
    .map((item) => kategoriRowHtml(item.kategori, item.berat_kg))
    .join("");
}

function getEditSetorItems() {
  return [...editSetorItemsEl.querySelectorAll(".tx-item-row")].map((row) => {
    const kategori = row.querySelector(".tx-kategori")?.value || "";
    const berat = parseFloat(row.querySelector(".tx-berat")?.value) || 0;
    const harga = hargaKategoriOf(kategori);
    return { kategori, berat_kg: berat, harga_per_kg: harga, total_rp: berat * harga };
  }).filter((item) => item.kategori && item.berat_kg > 0);
}

function editKalkulasi() {
  if (editTxJenis.value === "Setor") {
    editingFinalAmount = totalNilaiItems(getEditSetorItems());
  } else {
    editingFinalAmount = parseFloat(editInputJumlah.value) || 0;
  }
  editTxtTotal.textContent = formatRp(editingFinalAmount);
}

editSetorItemsEl?.addEventListener("input", editKalkulasi);
editSetorItemsEl?.addEventListener("change", editKalkulasi);
editSetorItemsEl?.addEventListener("click", (e) => {
  const removeBtn = e.target.closest(".tx-remove-item");
  if (!removeBtn) return;
  const rows = editSetorItemsEl.querySelectorAll(".tx-item-row");
  if (rows.length <= 1) {
    const weightInput = removeBtn.closest(".tx-item-row")?.querySelector(".tx-berat");
    if (weightInput) weightInput.value = "";
  } else {
    removeBtn.closest(".tx-item-row")?.remove();
  }
  editKalkulasi();
});

document.getElementById("btnEditTambahKategori")?.addEventListener("click", () => {
  editSetorItemsEl.insertAdjacentHTML("beforeend", kategoriRowHtml());
});

editInputJumlah?.addEventListener("input", editKalkulasi);

editTxJenis?.addEventListener("change", (e) => {
  const isSetor = e.target.value === "Setor";
  editWrapperSampah.style.display = isSetor ? "block" : "none";
  editInputJumlah.style.display = isSetor ? "none" : "block";
  editLabelInput.style.display = isSetor ? "none" : "block";
  editKalkulasi();
});

function openEditTxModal(uid, txId) {
  const tx = cache.transactions?.[uid]?.[txId];
  if (!tx) return;

  editingUID = uid;
  editingTxId = txId;
  editTxError.textContent = "";

  const isSetor = tx.tipe === "Setor";
  editTxJenis.value = isSetor ? "Setor" : "Tarik";
  editWrapperSampah.style.display = isSetor ? "block" : "none";
  editInputJumlah.style.display = isSetor ? "none" : "block";
  editLabelInput.style.display = isSetor ? "none" : "block";

  const date = tx.tanggal ? new Date(tx.tanggal) : new Date();
  editTxTanggal.value = isoDate(date);

  if (isSetor) {
    resetEditSetorItems(getSetorItems(tx));
  } else {
    editInputJumlah.value = tx.total_rp || "";
  }

  editKalkulasi();
  editTxModal.classList.remove("hidden");
}

function closeEditTxModal() {
  editTxModal.classList.add("hidden");
  editingUID = null;
  editingTxId = null;
}

document.getElementById("btnCloseEditTx")?.addEventListener("click", closeEditTxModal);
editTxModal?.addEventListener("click", (e) => {
  if (e.target === editTxModal) closeEditTxModal();
});

document.getElementById("btnSimpanEditTx")?.addEventListener("click", async () => {
  if (!editingUID || !editingTxId) return;

  const oldTx = cache.transactions?.[editingUID]?.[editingTxId];
  if (!oldTx) return;

  editTxError.textContent = "";

  const isSetor = editTxJenis.value === "Setor";

  // Setoran boleh Rp 0 (kategori berharga 0); penarikan tetap harus > 0.
  if (!isSetor && editingFinalAmount <= 0) {
    editTxError.textContent = "Nominal penarikan tidak boleh 0.";
    return;
  }
  let items = [];

  if (isSetor) {
    items = getEditSetorItems();
    if (!items.length) {
      editTxError.textContent = "Tambahkan minimal satu kategori dan berat sampah.";
      return;
    }
  }

  const user = cache.users?.[editingUID];
  const saldoSekarang = user?.saldo_terakhir || 0;

  const newTxnData = {
    ...oldTx,
    tipe: isSetor ? "Setor" : "Tarik",
    total_rp: editingFinalAmount,
    tanggal: new Date(`${editTxTanggal.value}T00:00:00`).toISOString(),
  };

  if (isSetor) {
    newTxnData.items = items;
    newTxnData.kategori = items.length === 1 ? items[0].kategori : "Multi-kategori";
    newTxnData.berat_kg = items.reduce((sum, item) => sum + item.berat_kg, 0);
  } else {
    delete newTxnData.items;
    delete newTxnData.kategori;
    delete newTxnData.berat_kg;
  }

  // Balikkan dulu efek transaksi lama ke saldo, baru terapkan efek yang baru
  // — supaya saldo tetap konsisten walau jenis transaksinya ikut diubah.
  const saldoBaru = saldoSekarang - saldoEffectOf(oldTx) + saldoEffectOf(newTxnData);

  if (saldoBaru < 0 && !confirm(`Perubahan ini akan membuat saldo nasabah menjadi minus (${formatRp(saldoBaru)}). Tetap simpan?`)) {
    return;
  }

  try {
    const updates = {};
    updates[`users/${editingUID}/saldo_terakhir`] = saldoBaru;
    updates[`transactions/${editingUID}/${editingTxId}`] = newTxnData;

    await dualUpdate(updates);

    closeEditTxModal();

    if (currentUID === editingUID) await cariNasabah(editingUID);
    await loadDashboard();
  } catch (err) {
    console.error(err);
    editTxError.textContent = "Gagal menyimpan perubahan. Cek koneksi atau rules Firebase.";
  }
});

// ============================================================================
// Boot
// (loadDashboard() dipanggil dari dalam onAuthStateChanged di atas, setelah
// login & pengecekan allowlist admin_emails berhasil)
// ============================================================================
