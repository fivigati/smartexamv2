/* SMART EXAM V2 - DASHBOARD PENGELOLA
   Hak akses diperiksa di database (db/004), bukan di halaman ini.
   Semua menu memakai satu data dari owner_dashboard, ditambah tabel plans. */

const $ = id => document.getElementById(id);

const ownerDb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { storageKey: 'smartexam-pengelola' }
});

const PAGE_SIZE = 10;
const LOG_LIMIT = 50; // batas baris riwayat dari owner_dashboard
const PLAN_NAME = { free: 'Free', plus: 'Plus', pro: 'Pro', ultra: 'Ultra' };
const PLAN_STYLE = {
    free: 'bg-slate-100 text-slate-700 border-slate-200',
    plus: 'bg-sky-50 text-sky-700 border-sky-200',
    pro: 'bg-purple-50 text-purple-700 border-purple-200',
    ultra: 'bg-pink-50 text-pink-700 border-pink-200'
};
const PLAN_BAR = { free: 'bg-slate-400', plus: 'bg-sky-500', pro: 'bg-purple-500', ultra: 'bg-pink-500' };
const CYCLE_NAME = { monthly: 'Bulanan', yearly: 'Tahunan' };
const FEATURE_NAME = {
    reset_session: 'Reset sesi ujian', import_students: 'Impor siswa dari Excel', violations: 'Log pelanggaran dan berita acara',
    exam_settings: 'Pengaturan keamanan ujian', multi_device: 'Izin ganti perangkat', live_monitor: 'Pantau langsung',
    student_photo: 'Foto siswa', reports: 'Laporan (segera)'
};

const PAGES = {
    dashboard: { label: 'Dashboard', icon: 'icon-layout-dashboard', subtitle: 'Ringkasan semua sekolah dan hal yang perlu ditindak.' },
    schools: {
        label: 'Data Sekolah', icon: 'icon-school', group: 'Kelola', subtitle: 'Aktifkan sekolah, atur akun, dan lihat rinciannya.',
        search: 'Cari sekolah, NPSN, atau admin',
        tabs: { all: 'Semua', active: 'Aktif', pending: 'Belum Aktif', nologin: 'Belum Bisa Login' },
        count: () => schools.filter(s => !s.is_active).length
    },
    subscriptions: {
        label: 'Langganan', icon: 'icon-credit-card', group: 'Kelola', subtitle: 'Masa aktif paket, diurutkan dari yang paling cepat habis.',
        search: 'Cari sekolah atau NPSN',
        tabs: { all: 'Semua', paid: 'Berbayar', expiring: 'Segera Habis', expired: 'Berakhir', free: 'Free' },
        count: () => schools.filter(s => planState(s).expiring).length
    },
    sessions: {
        label: 'Sesi Ujian', icon: 'icon-radio-tower', group: 'Kelola', subtitle: 'Sesi, blokir, dan pelanggaran di setiap sekolah.',
        search: 'Cari sekolah atau NPSN',
        tabs: { all: 'Semua', online: 'Sedang Ujian', blocked: 'Terblokir' }
    },
    plans: { label: 'Paket', icon: 'icon-gem', group: 'Lainnya', subtitle: 'Kuota dan fitur setiap paket.' },
    logs: { label: 'Riwayat', icon: 'icon-history', group: 'Lainnya', subtitle: 'Perubahan yang dilakukan pengelola.', search: 'Cari sekolah atau perubahan' }
};

let schools = [];
let logs = [];
let plans = [];
let page = 'dashboard';
let pageNo = 1;
let tab = 'all';
let detailNpsn = null;
let toastTimer = null;
let submitAction = null;

/* ---------- Pembantu ---------- */

// Data sekolah diisi pendaftar, jadi selalu dipasang sebagai teks biasa.
function node(tag, className = '', text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

function group(tag, className, ...children) {
    const el = node(tag, className);
    el.append(...children);
    return el;
}

const date = value => new Date(value).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Jakarta' });
const dateTime = value => new Date(value).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
const ymd = value => new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
const number = value => Number(value).toLocaleString('id-ID');
const sum = key => schools.reduce((total, s) => total + Number(s[key] || 0), 0);

function button(label, iconName, className, onClick, disabled = false) {
    const el = group('button', className, node('i', iconName), label);
    el.type = 'button';
    el.disabled = disabled;
    el.addEventListener('click', onClick);
    return el;
}

function externalLink(label, iconName, className, href) {
    const a = group('a', className, node('i', iconName), label);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    return a;
}

function whatsapp(school, text) {
    const digits = String(school.whatsapp || '').replace(/\D/g, '').replace(/^0/, '62');
    return digits ? `https://wa.me/${digits}${text ? '?text=' + encodeURIComponent(text) : ''}` : '';
}

// Dialog menutupi seluruh halaman, jadi notifikasi dipindah ke dialog yang paling atas.
function toast(text, isError = false) {
    const el = $('toast');
    ($('modal').open ? $('modal') : $('detail').open ? $('detail') : document.body).append(el);
    el.replaceChildren(node('i', `mr-2 ${isError ? 'icon-circle-alert' : 'icon-circle-check'}`), text);
    el.classList.remove('hidden', 'bg-rose-600', 'bg-emerald-700');
    el.classList.add(isError ? 'bg-rose-600' : 'bg-emerald-700');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 6000);
}

/* ---------- Status paket ---------- */
function planState(school) {
    if (school.plan === 'free') return { text: 'Tanpa batas waktu', tone: 'text-slate-600' };
    if (!school.plan_expires_at) return { text: 'Masa aktif belum diatur', tone: 'text-amber-700' };
    // plan_expires_at = awal hari sesudah hari terakhir.
    const end = new Date(school.plan_expires_at).getTime();
    const last = date(end - 1);
    const days = Math.ceil((end - Date.now()) / 86400000);
    if (days <= 0) return { text: `Berakhir ${last}, dihitung Free`, last, tone: 'text-rose-700', expired: true };
    return {
        text: `Sampai ${last} (${days} hari lagi)`, last,
        tone: days <= 7 ? 'text-amber-700' : 'text-emerald-700',
        expiring: days <= 7
    };
}

// Paket yang berlaku sekarang. Yang lewat masa aktif dihitung Free, sama seperti di database.
const activePlan = school => planState(school).expired ? 'free' : school.plan;

function quota(school) {
    const plan = plans.find(p => p.code === activePlan(school));
    if (!plan) return number(school.students);
    return `${number(school.students)} / ${plan.max_students == null ? 'tanpa batas' : number(plan.max_students)}`;
}

function reminder(school) {
    const state = planState(school);
    if (!state.last) return '';
    return whatsapp(school, `Halo Admin ${school.school_name}, masa aktif paket ${PLAN_NAME[school.plan] || school.plan} Smart Exam ${state.expired ? 'sudah berakhir' : 'akan berakhir'} pada ${state.last}. Silakan balas pesan ini untuk memperpanjang.`);
}

/* ---------- Dialog ---------- */
function openModal({ title, school, body, ok, danger, onSubmit }) {
    $('modalTitle').textContent = title;
    $('modalSchool').textContent = `${school.school_name} • ${school.npsn}`;
    $('modalBody').replaceChildren(...body);
    $('modalError').classList.add('hidden');
    $('modalOk').textContent = ok;
    $('modalOk').className = `${danger ? 'danger' : 'primary'} flex-1`;
    $('modalOk').disabled = false;
    submitAction = onSubmit;
    $('modal').showModal();
}

function startSubmit() {
    $('modalError').classList.add('hidden');
    $('modalOk').disabled = true;
}

function failSubmit(message) {
    $('modalOk').disabled = false;
    $('modalError').textContent = `Gagal disimpan: ${message}`;
    $('modalError').classList.remove('hidden');
}

async function send(name, args, describe) {
    startSubmit();
    const { data, error } = await ownerDb.rpc(name, args);
    if (error) return failSubmit(error.message);
    $('modal').close();
    if (await load()) toast(describe(data));
    else toast('Tersimpan, tetapi data terbaru belum termuat. Tekan Muat Ulang.', true);
}

function askActive(school) {
    const active = !school.is_active;
    openModal({
        title: active ? 'Aktifkan sekolah' : 'Nonaktifkan sekolah',
        school,
        body: [node('p', '', active
            ? 'Guru bisa membuka dashboard, dan sekolah muncul di pilihan login siswa.'
            : 'Dashboard guru terkunci, dan sekolah hilang dari pilihan login siswa. Jangan lakukan saat ujian berlangsung.')],
        ok: active ? 'Aktifkan' : 'Nonaktifkan',
        danger: !active,
        onSubmit: () => send('owner_set_active', { p_npsn: school.npsn, p_active: active },
            () => `${school.school_name} ${active ? 'diaktifkan' : 'dinonaktifkan'}.`)
    });
}

// Hari terakhir periode baru. Perpanjangan paket yang sama menyambung sisa masa aktif.
function suggestedEnd(school, plan, cycle) {
    const running = school.plan === plan && school.plan_expires_at && new Date(school.plan_expires_at) > new Date();
    const [y, m, d] = ymd(running ? school.plan_expires_at : Date.now()).split('-').map(Number);
    const months = cycle === 'yearly' ? 12 : 1;
    const lastDayOfTarget = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
    const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDayOfTarget)));
    end.setUTCDate(end.getUTCDate() - 1);
    return end.toISOString().slice(0, 10);
}

function field(label, control) {
    const wrap = node('label', 'block');
    wrap.append(node('span', 'label', label), control);
    return wrap;
}

function choice(options, selected) {
    const select = node('select', 'field');
    Object.entries(options).forEach(([value, label]) => select.add(new Option(label, value, false, value === selected)));
    return select;
}

function askPlan(school) {
    const plan = choice(PLAN_NAME, school.plan);
    const cycle = choice(CYCLE_NAME, school.billing_cycle || 'monthly');
    const until = node('input', 'field');
    until.type = 'date';
    until.min = ymd(Date.now());
    const paid = node('div', 'space-y-3');
    paid.append(field('Periode', cycle), field('Berlaku sampai', until));
    const note = node('p', 'text-slate-600');

    const update = () => {
        const isPaid = plan.value !== 'free';
        paid.classList.toggle('hidden', !isPaid);
        until.required = isPaid;
        if (isPaid) until.value = suggestedEnd(school, plan.value, cycle.value);
        note.textContent = !isPaid ? 'Paket Free tidak punya masa aktif.'
            : school.plan === plan.value ? 'Perpanjangan dihitung dari akhir masa aktif yang masih berjalan. Tanggal bisa diubah.'
                : 'Paket baru dihitung mulai hari ini. Tanggal bisa diubah.';
    };
    plan.addEventListener('change', update);
    cycle.addEventListener('change', update);
    update();

    openModal({
        title: 'Atur paket',
        school,
        body: [field('Paket', plan), paid, note],
        ok: 'Simpan',
        onSubmit: () => send('owner_set_plan', {
            p_npsn: school.npsn,
            p_plan: plan.value,
            p_cycle: plan.value === 'free' ? null : cycle.value,
            p_until: plan.value === 'free' ? null : until.value
        }, () => `Paket ${PLAN_NAME[plan.value]} untuk ${school.school_name}.`)
    });
}

// Tanpa huruf/angka yang mirip (0 O 1 l I).
function randomPassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    return Array.from(crypto.getRandomValues(new Uint32Array(10)), n => chars[n % chars.length]).join('');
}

// Membuat akun login tanpa mengganti sesi pengelola.
async function createLogin(npsn, password) {
    const temp = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, storageKey: 'smartexam-buat-akun' }
    });
    const { error } = await temp.auth.signUp({ email: `${npsn}@smartexam.id`, password });
    return error;
}

function askPassword(school) {
    const input = node('input', 'field');
    input.value = randomPassword();
    input.minLength = 8;
    input.maxLength = 72;
    input.required = true;
    input.autocomplete = 'off';
    openModal({
        title: 'Atur password',
        school,
        body: [
            node('p', '', 'Password lama tidak bisa dilihat. Yang baru menggantikannya, dan guru masuk dengan NPSN serta password ini.'),
            field('Password baru', input),
            button('Salin password', 'icon-copy', 'ghost w-full', async () => {
                try {
                    await navigator.clipboard.writeText(input.value);
                    toast('Password disalin.');
                } catch {
                    input.select();
                    toast('Tidak bisa menyalin otomatis. Salin dari kolom password.', true);
                }
            }),
            node('p', 'rounded-2xl bg-amber-50 text-amber-700 font-bold p-3', 'Salin dulu. Setelah disimpan, password tidak bisa ditampilkan lagi.')
        ],
        ok: 'Simpan',
        onSubmit: () => savePassword(school, input.value)
    });
}

async function savePassword(school, password) {
    startSubmit();
    const args = { p_npsn: school.npsn, p_password: password };
    let { data, error } = await ownerDb.rpc('owner_set_password', args);
    if (!error && data === 'no_login') {
        error = await createLogin(school.npsn, password);
        if (!error) ({ data, error } = await ownerDb.rpc('owner_set_password', args));
    }
    if (error || data !== 'ok') {
        return failSubmit(error ? error.message : 'Akun login belum terbentuk.');
    }
    $('modal').close();
    await load();
    toast(`Password ${school.school_name} sudah diganti.`);
}

const RESETS = {
    blocked: {
        title: 'Buka blokir', confirm: false,
        text: s => `${s.blocked} sesi terblokir dihapus beserta pelanggarannya, dan siswanya diaktifkan kembali. Sesi lain tidak berubah.`
    },
    sessions: {
        title: 'Reset semua sesi', confirm: true,
        text: s => `${s.sessions} sesi dihapus, termasuk yang sudah selesai. Siswa bisa mengerjakan ulang ujian, dan yang terblokir sistem diaktifkan kembali.`
    },
    violations: {
        title: 'Reset pelanggaran', confirm: true,
        text: s => `${s.violations} catatan pelanggaran dihapus permanen. Hitungan pelanggaran mulai dari nol. Blokir tidak dibuka.`
    }
};

function askReset(school, mode) {
    const reset = RESETS[mode];
    const body = [node('p', '', reset.text(school))];
    if (school.online > 0) {
        body.push(node('p', 'rounded-2xl bg-amber-50 text-amber-700 font-bold p-3', `${school.online} siswa sedang ujian. Reset bisa mengganggu mereka.`));
    }
    let typed = null;
    if (reset.confirm) {
        typed = node('input', 'field');
        typed.inputMode = 'numeric';
        typed.autocomplete = 'off';
        body.push(field(`Ketik ${school.npsn} untuk melanjutkan`, typed));
    }
    openModal({
        title: reset.title, school, body, ok: reset.title, danger: true,
        onSubmit: () => send('owner_reset', { p_npsn: school.npsn, p_mode: mode },
            r => `${r.sessions} sesi, ${r.violations} pelanggaran dihapus; ${r.students} siswa dipulihkan.`)
    });
    if (typed) {
        $('modalOk').disabled = true;
        typed.addEventListener('input', () => { $('modalOk').disabled = typed.value.trim() !== school.npsn; });
    }
}

/* ---------- Bagian tampilan ---------- */

const planPill = code => node('span', `pill ${PLAN_STYLE[code] || PLAN_STYLE.free}`, PLAN_NAME[code] || code);
const statusPill = school => node('span', `pill ${school.is_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`, school.is_active ? 'Aktif' : 'Belum aktif');

const TONE = {
    purple: ['border-purple-200 bg-gradient-to-br from-white to-purple-50 text-purple-600', 'bg-purple-100 text-purple-600'],
    emerald: ['border-emerald-200 bg-gradient-to-br from-white to-emerald-50 text-emerald-600', 'bg-emerald-100 text-emerald-700'],
    amber: ['border-amber-200 bg-gradient-to-br from-white to-amber-50 text-amber-600', 'bg-amber-100 text-amber-700'],
    rose: ['border-rose-200 bg-gradient-to-br from-white to-rose-50 text-rose-600', 'bg-rose-100 text-rose-600']
};

// go = [menu, tab] yang dibuka saat kartu ditekan.
function stat(label, value, note, iconName, tone, go) {
    const el = group(go ? 'button' : 'div', `stat ${TONE[tone][0]}`,
        group('div', 'flex items-center gap-2.5',
            group('span', `tile ${TONE[tone][1]}`, node('i', iconName)),
            node('span', 'text-[.8125rem] font-bold text-slate-700 leading-tight', label)),
        node('div', 'text-2xl md:text-3xl font-extrabold text-slate-900 mt-3', number(value)),
        node('div', 'text-[.8125rem] text-slate-600 mt-0.5', note),
        node('i', `${iconName} ghost-icon`));
    if (go) {
        el.type = 'button';
        el.addEventListener('click', () => switchPage(...go));
    }
    return el;
}

function section(title, note, iconName, tone, ...children) {
    return group('section', 'card p-4 md:p-5 min-w-0',
        group('div', 'sec-head',
            group('span', `tile ${tone}`, node('i', iconName)),
            group('div', 'min-w-0', node('h2', 'font-bold text-slate-900', title), node('p', 'text-[.8125rem] text-slate-600', note))),
        ...children);
}

const empty = (text, iconName = 'icon-inbox') => group('div', 'py-10 text-center text-sm text-slate-600',
    node('i', `${iconName} text-3xl mb-3 !block mx-auto w-fit text-purple-300`), text);

const main = school => group('td', 'c-main',
    node('div', 'font-bold text-slate-900', school.school_name), node('div', 'sub', `NPSN ${school.npsn}`));

function info(label, ...children) {
    const td = group('td', 'c-info', group('div', '', ...children));
    td.dataset.label = label;
    return td;
}

const actionsCell = (...items) => group('td', 'c-act', group('div', '', ...items.filter(Boolean)));

function table(heads, rows, toRow, noun) {
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    pageNo = Math.min(Math.max(1, pageNo), pages);
    const start = (pageNo - 1) * PAGE_SIZE;
    const shown = rows.slice(start, start + PAGE_SIZE);
    const body = node('tbody');
    if (shown.length) body.append(...shown.map(row => group('tr', '', ...toRow(row))));
    else {
        const td = group('td', 'c-empty', empty(`Tidak ada ${noun} yang cocok.`));
        td.colSpan = heads.length;
        body.append(group('tr', '', td));
    }
    const arrow = (label, iconName, step, disabled) => {
        const el = button('', iconName, 'act-btn', () => { pageNo += step; renderContent(); }, disabled);
        el.setAttribute('aria-label', label);
        return el;
    };
    return group('div', 'card overflow-hidden',
        group('div', 'overflow-x-auto', group('table', 'w-full',
            group('thead', 'bg-slate-50', group('tr', '', ...heads.map(h => node('th', '', h)))), body)),
        group('div', 'flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100',
            node('p', 'text-sm text-slate-600', rows.length ? `Menampilkan ${start + 1} - ${start + shown.length} dari ${rows.length} ${noun}` : `Tidak ada ${noun}`),
            group('div', 'flex items-center gap-1 shrink-0',
                arrow('Halaman sebelumnya', 'icon-chevron-left', -1, pageNo <= 1),
                node('span', 'text-sm font-semibold text-slate-700 px-1', `${pageNo} / ${pages}`),
                arrow('Halaman berikutnya', 'icon-chevron-right', 1, pageNo >= pages))));
}

const matches = (...values) => values.join(' ').toLowerCase().includes($('search').value.trim().toLowerCase());
const byName = (a, b) => String(a.school_name).localeCompare(String(b.school_name), 'id', { numeric: true });

/* ---------- Isi setiap menu ---------- */

function logItem(log) {
    return group('li', 'flex gap-3 py-2.5 text-sm',
        node('span', 'w-24 shrink-0 text-slate-600', dateTime(log.at)),
        group('div', 'min-w-0', node('b', 'text-slate-800', `${log.action} • ${log.school_name || log.npsn}`), node('div', 'text-slate-600', log.detail)));
}

function todoItem(school, text, tone, action) {
    return group('li', 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3',
        group('div', 'min-w-0 flex-1 basis-40', node('div', 'font-bold text-sm text-slate-900', school.school_name), node('div', `text-[.8125rem] font-semibold ${tone}`, text)),
        action);
}

function renderDashboard() {
    const LIMIT = 5;
    const pending = schools.filter(s => !s.is_active).map(s =>
        todoItem(s, 'Belum aktif', 'text-amber-700', button('Periksa', 'icon-eye', 'act-btn purple', () => openDetail(s.npsn))));
    const ending = schools.filter(s => planState(s).expiring || planState(s).expired)
        .sort((a, b) => Math.abs(new Date(a.plan_expires_at) - Date.now()) - Math.abs(new Date(b.plan_expires_at) - Date.now()))
        .map(s => todoItem(s, `${PLAN_NAME[s.plan] || s.plan}: ${planState(s).text}`, planState(s).tone, button('Atur paket', 'icon-gem', 'act-btn purple', () => askPlan(s))));
    const list = (items, none, go) => {
        const box = group('ul', 'space-y-2.5', ...items.slice(0, LIMIT));
        if (!items.length) return empty(none, 'icon-circle-check');
        return items.length > LIMIT
            ? group('div', '', box, button(`Lihat semua (${items.length})`, 'icon-arrow-right', 'act-btn purple w-full mt-3', () => switchPage(...go)))
            : box;
    };

    const spread = Object.keys(PLAN_NAME).map(code => {
        const count = schools.filter(s => activePlan(s) === code).length;
        const bar = node('div', `h-full rounded-full ${PLAN_BAR[code]}`);
        bar.style.width = `${schools.length ? count / schools.length * 100 : 0}%`;
        return group('div', 'rounded-xl border border-slate-200 p-3',
            group('div', 'flex items-center justify-between gap-2', planPill(code), node('b', 'text-slate-900', `${count} sekolah`)),
            group('div', 'h-2 rounded-full bg-slate-100 mt-3 overflow-hidden', bar));
    });

    return group('div', 'space-y-4 md:space-y-6',
        group('div', 'grid lg:grid-cols-2 gap-4 md:gap-6',
            section('Sekolah Belum Aktif', 'Dashboard guru terbuka setelah sekolah diaktifkan.', 'icon-hourglass', 'bg-amber-100 text-amber-700', list(pending, 'Semua sekolah sudah aktif.', ['schools', 'pending'])),
            section('Masa Aktif Paket', 'Habis dalam 7 hari atau sudah berakhir.', 'icon-calendar-clock', 'bg-rose-100 text-rose-600', list(ending, 'Tidak ada paket yang segera habis.', ['subscriptions', 'all']))),
        section('Sebaran Paket', 'Paket yang berlaku sekarang. Yang sudah berakhir dihitung Free.', 'icon-gem', 'bg-purple-100 text-purple-600',
            group('div', 'grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3', ...spread)),
        section('Perubahan Terakhir', 'Sudah tersimpan di database.', 'icon-history', 'bg-violet-100 text-violet-600',
            logs.length ? group('div', '', group('ul', 'divide-y divide-slate-100', ...logs.slice(0, LIMIT).map(logItem)),
                button('Lihat riwayat', 'icon-arrow-right', 'act-btn purple w-full mt-3', () => switchPage('logs'))) : empty('Belum ada perubahan.')));
}

function renderSchools() {
    const rows = schools.filter(s => matches(s.school_name, s.npsn, s.operator_name || '') && (
        tab === 'all' || (tab === 'active' && s.is_active) || (tab === 'pending' && !s.is_active) || (tab === 'nologin' && !Number(s.logins))));
    return table(['Sekolah', 'Admin', 'Siswa', 'Paket', 'Status', 'Aksi'], rows, s => [
        main(s),
        info('Admin', node('div', '', s.operator_name || 'Belum tercatat'), node('div', 'sub', s.whatsapp || 'Tanpa WhatsApp')),
        info('Siswa', node('span', 'whitespace-nowrap', quota(s))),
        info('Paket', planPill(activePlan(s))),
        group('td', 'c-status', statusPill(s)),
        actionsCell(
            button('Detail', 'icon-eye', 'act-btn purple', () => openDetail(s.npsn)),
            !s.is_active && button('Aktifkan', 'icon-power', 'act-btn green', () => askActive(s)))
    ], 'sekolah');
}

function renderSubscriptions() {
    const end = s => s.plan === 'free' ? Infinity : s.plan_expires_at ? new Date(s.plan_expires_at).getTime() : Number.MAX_VALUE;
    const rows = schools.filter(s => {
        const state = planState(s);
        return matches(s.school_name, s.npsn) && (tab === 'all'
            || (tab === 'paid' && s.plan !== 'free' && !state.expired) || (tab === 'free' && s.plan === 'free')
            || (tab === 'expiring' && state.expiring) || (tab === 'expired' && state.expired));
    }).sort((a, b) => end(a) === end(b) ? byName(a, b) : end(a) - end(b));
    return table(['Sekolah', 'Periode', 'Masa Aktif', 'Siswa', 'Paket', 'Aksi'], rows, s => {
        const link = reminder(s);
        return [
            main(s),
            info('Periode', CYCLE_NAME[s.billing_cycle] || '-'),
            info('Masa aktif', node('span', `font-semibold ${planState(s).tone}`, planState(s).text)),
            info('Siswa', node('span', 'whitespace-nowrap', quota(s))),
            group('td', 'c-status', planPill(s.plan)),
            actionsCell(
                button('Atur paket', 'icon-gem', 'act-btn purple', () => askPlan(s)),
                link && externalLink('Ingatkan', 'fab fa-whatsapp', 'act-btn green', link))
        ];
    }, 'sekolah');
}

function renderSessions() {
    const rows = schools.filter(s => matches(s.school_name, s.npsn) && (
        tab === 'all' || (tab === 'online' && s.online > 0) || (tab === 'blocked' && s.blocked > 0)))
        .sort((a, b) => b.online - a.online || b.blocked - a.blocked || byName(a, b));
    const count = (value, tone) => node('span', value > 0 ? `font-bold ${tone}` : 'text-slate-500', number(value));
    return table(['Sekolah', 'Sedang Ujian', 'Total Sesi', 'Terblokir', 'Pelanggaran', 'Aksi'], rows, s => [
        main(s),
        info('Sedang ujian', count(s.online, 'text-emerald-700')),
        info('Total sesi', count(s.sessions, 'text-slate-900')),
        info('Terblokir', count(s.blocked, 'text-rose-700')),
        info('Pelanggaran', count(s.violations, 'text-amber-700')),
        actionsCell(
            button('Buka blokir', 'icon-lock-open', 'act-btn green', () => askReset(s, 'blocked'), !s.blocked),
            button('Reset sesi', 'icon-rotate-ccw', 'act-btn red', () => askReset(s, 'sessions'), !s.sessions),
            button('Reset pelanggaran', 'icon-eraser', 'act-btn red', () => askReset(s, 'violations'), !s.violations))
    ], 'sekolah');
}

function renderPlans() {
    if (!plans.length) return group('div', 'card', empty('Daftar paket belum termuat. Tekan Muat Ulang.'));
    const limit = (value, unit) => value == null ? 'Tanpa batas' : `${number(value)} ${unit}`;
    return group('div', 'grid sm:grid-cols-2 xl:grid-cols-4 gap-4', ...plans.map(p => {
        const lines = [['Siswa', limit(p.max_students, 'siswa')], ['Jadwal ujian', limit(p.max_exams, 'jadwal')],
            ['Ujian per hari', limit(p.max_exams_per_day, 'ujian')], ['Sekali impor', limit(p.max_import, 'baris')]];
        const features = Object.keys(FEATURE_NAME).filter(f => (p.features || []).includes(f));
        return group('section', 'card p-4 md:p-5',
            group('div', 'flex items-center justify-between gap-2 pb-4 border-b border-slate-100',
                node('h2', 'text-lg font-extrabold text-slate-900', p.name),
                node('span', `pill ${PLAN_STYLE[p.code] || PLAN_STYLE.free}`, `${schools.filter(s => activePlan(s) === p.code).length} sekolah`)),
            group('dl', 'py-4 space-y-2 text-sm', ...lines.map(([k, v]) =>
                group('div', 'flex justify-between gap-3', node('dt', 'text-slate-600', k), node('dd', 'font-bold text-slate-900 text-right', v)))),
            group('ul', 'pt-4 border-t border-slate-100 space-y-2 text-sm', ...features.map(f =>
                group('li', 'flex gap-2', node('i', 'icon-check text-emerald-600 mt-0.5'), FEATURE_NAME[f]))));
    }));
}

function renderLogs() {
    const rows = logs.filter(l => matches(l.school_name || '', l.npsn, l.action, l.detail));
    return group('div', 'space-y-3',
        table(['Sekolah', 'Waktu', 'Perubahan', 'Keterangan'], rows, l => [
            main({ school_name: l.school_name || 'Sekolah sudah dihapus', npsn: l.npsn }),
            info('Waktu', dateTime(l.at)),
            info('Perubahan', node('b', 'text-slate-800', l.action)),
            info('Keterangan', l.detail)
        ], 'perubahan'),
        node('p', 'text-[.8125rem] text-slate-600', `Hanya ${LOG_LIMIT} perubahan terakhir yang ditampilkan.`));
}

const VIEWS = { dashboard: renderDashboard, schools: renderSchools, subscriptions: renderSubscriptions, sessions: renderSessions, plans: renderPlans, logs: renderLogs };

function renderStats() {
    const pending = schools.filter(s => !s.is_active).length;
    const paid = schools.filter(s => activePlan(s) !== 'free').length;
    const online = sum('online');
    const cards = {
        dashboard: () => [
            stat('Sekolah', schools.length, `${number(sum('students'))} siswa terdaftar`, 'icon-school', 'purple', ['schools', 'all']),
            stat('Belum Aktif', pending, 'Menunggu diaktifkan', 'icon-hourglass', 'amber', ['schools', 'pending']),
            stat('Paket Berbayar', paid, `${schools.length - paid} sekolah Free`, 'icon-gem', 'emerald', ['subscriptions', 'paid']),
            stat('Sedang Ujian', online, `Di ${schools.filter(s => s.online > 0).length} sekolah`, 'icon-radio-tower', 'rose', ['sessions', 'online'])
        ],
        sessions: () => [
            stat('Sedang Ujian', online, 'Siswa', 'icon-radio-tower', 'emerald'),
            stat('Total Sesi', sum('sessions'), 'Termasuk yang selesai', 'icon-list-checks', 'purple'),
            stat('Terblokir', sum('blocked'), 'Sesi', 'icon-lock', 'rose'),
            stat('Pelanggaran', sum('violations'), 'Catatan', 'icon-triangle-alert', 'amber')
        ]
    }[page];
    $('stats').classList.toggle('hidden', !cards);
    $('stats').replaceChildren(...(cards ? cards() : []));
}

function renderMenu() {
    let last;
    $('menu').replaceChildren(...Object.entries(PAGES).flatMap(([key, item]) => {
        const el = button('', item.icon, `menu-item${key === page ? ' active' : ''}`, () => switchPage(key));
        el.append(node('span', 'flex-1', item.label));
        if (key === page) el.setAttribute('aria-current', 'page');
        const count = item.count?.();
        if (count) el.append(node('span', 'menu-count', String(count)));
        const title = item.group && item.group !== last ? [node('p', 'px-3 pt-4 pb-1 text-xs font-semibold text-slate-600', item.group)] : [];
        last = item.group;
        return [...title, el];
    }));
}

function renderTabs() {
    const { tabs, search } = PAGES[page];
    $('tools').classList.toggle('hidden', !search);
    $('search').placeholder = search || '';
    $('search').setAttribute('aria-label', search || '');
    $('tabs').classList.toggle('hidden', !tabs);
    $('tabs').replaceChildren(...Object.entries(tabs || {}).map(([key, label]) => {
        const el = node('button', key === tab ? 'on' : '', label);
        el.type = 'button';
        el.setAttribute('aria-pressed', key === tab);
        el.addEventListener('click', () => { tab = key; pageNo = 1; renderTabs(); renderContent(); });
        return el;
    }));
}

const renderContent = () => $('content').replaceChildren(VIEWS[page]());

function render() {
    $('pageTitle').textContent = PAGES[page].label;
    $('pageSubtitle').textContent = PAGES[page].subtitle;
    renderMenu();
    renderStats();
    renderTabs();
    renderContent();
}

function switchPage(key, nextTab = 'all') {
    page = key;
    tab = nextTab;
    pageNo = 1;
    $('search').value = '';
    history.replaceState(null, '', `#${key}`);
    toggleSidebar(false);
    render();
    window.scrollTo(0, 0);
}

function toggleSidebar(open) {
    $('sidebar').classList.toggle('-translate-x-full', !open);
    $('sidebar').classList.toggle('invisible', !open);
    $('sideBackdrop').classList.toggle('hidden', !open);
}

/* ---------- Detail sekolah ---------- */

function renderDetail() {
    const s = schools.find(x => x.npsn === detailNpsn);
    if (!s) return $('detail').close();
    const state = planState(s);
    const lastChange = logs.find(l => l.npsn === s.npsn);
    const box = (label, value, tone = 'text-slate-900') => group('div', 'rounded-xl border border-slate-200 bg-slate-50/60 p-3',
        node('div', 'text-[.8125rem] text-slate-600', label), node('div', `font-extrabold mt-0.5 ${tone}`, value));
    const block = (title, ...children) => group('section', '', node('h3', 'text-sm font-bold text-slate-900 mb-2.5', title), ...children);
    const chat = whatsapp(s);

    $('detailTitle').textContent = s.school_name;
    $('detailSub').textContent = `NPSN ${s.npsn}`;
    $('detailBody').replaceChildren(
        group('div', 'flex flex-wrap gap-2', statusPill(s), planPill(s.plan)),
        block('Sekolah',
            group('div', 'text-sm space-y-1 text-slate-700',
                node('p', '', `Admin: ${s.operator_name || 'belum tercatat'}`),
                node('p', '', `WhatsApp: ${s.whatsapp || '-'}`),
                node('p', Number(s.logins) ? '' : 'font-semibold text-amber-700', `Akun yang bisa login: ${s.logins} dari ${s.accounts}`)),
            group('div', 'flex flex-wrap gap-2 mt-3',
                button(s.is_active ? 'Nonaktifkan' : 'Aktifkan', 'icon-power', s.is_active ? 'danger-quiet' : 'primary', () => askActive(s)),
                button('Atur password', 'icon-key-round', 'ghost', () => askPassword(s), !/^\d{8}$/.test(s.npsn)),
                ...(chat ? [externalLink('WhatsApp', 'fab fa-whatsapp', 'ghost', chat)] : []),
                externalLink('Cek NPSN', 'icon-external-link', 'ghost', `https://referensi.data.kemendikdasmen.go.id/satpen/cari?q=${encodeURIComponent(s.npsn)}`))),
        block('Paket',
            node('p', `text-sm font-semibold ${state.tone}`, `${PLAN_NAME[s.plan] || s.plan}${s.billing_cycle ? ' ' + CYCLE_NAME[s.billing_cycle].toLowerCase() : ''} • ${state.text}`),
            group('div', 'mt-3', button('Atur paket', 'icon-gem', 'ghost', () => askPlan(s)))),
        block('Data ujian',
            group('div', 'grid grid-cols-2 sm:grid-cols-3 gap-2.5',
                box('Siswa', quota(s)),
                box('Siswa nonaktif', number(s.inactive_students), s.inactive_students > 0 ? 'text-rose-700' : undefined),
                box('Jadwal ujian', number(s.exams)),
                box('Sedang ujian', number(s.online), s.online > 0 ? 'text-emerald-700' : undefined),
                box('Total sesi', number(s.sessions)),
                box('Sesi terblokir', number(s.blocked), s.blocked > 0 ? 'text-rose-700' : undefined),
                box('Pelanggaran', number(s.violations))),
            group('div', 'flex flex-wrap gap-2 mt-3',
                button('Buka blokir', 'icon-lock-open', 'ghost', () => askReset(s, 'blocked'), !s.blocked),
                button('Reset sesi', 'icon-rotate-ccw', 'danger-quiet', () => askReset(s, 'sessions'), !s.sessions),
                button('Reset pelanggaran', 'icon-eraser', 'danger-quiet', () => askReset(s, 'violations'), !s.violations))),
        node('p', 'text-[.8125rem] text-slate-600', lastChange
            ? `Perubahan terakhir: ${lastChange.action}, ${dateTime(lastChange.at)}` : 'Tidak ada di riwayat perubahan terbaru.'));
}

function openDetail(npsn) {
    detailNpsn = npsn;
    renderDetail();
    $('detail').showModal();
    $('detail').scrollTop = 0;
}

/* ---------- Memuat data ---------- */

function showView(name) {
    ['viewLoading', 'viewLogin', 'viewPanel'].forEach(id => $(id).classList.toggle('hidden', id !== name));
}

function showLogin() {
    $('modal').close();
    $('detail').close();
    schools = [];
    logs = [];
    $('content').replaceChildren();
    $('stats').replaceChildren();
    $('detailBody').replaceChildren();
    showView('viewLogin');
}

async function load() {
    const [{ data, error }, planResult] = await Promise.all([
        ownerDb.rpc('owner_dashboard'),
        plans.length ? { data: plans } : ownerDb.from('plans').select('*').order('sort_order')
    ]);
    if (error) {
        // Hanya keluar jika memang tidak berhak, bukan karena koneksi.
        if (/bukan pengelola|permission denied|jwt/i.test(error.message)) {
            await ownerDb.auth.signOut();
            showLogin();
        }
        toast(`Gagal memuat: ${error.message}`, true);
        return false;
    }
    schools = data.schools;
    logs = data.log;
    plans = planResult.data || [];
    $('loadedAt').textContent = `Data per ${dateTime(Date.now())}`;
    render();
    if ($('detail').open) renderDetail();
    showView('viewPanel');
    return true;
}

async function start() {
    $('retryBtn').classList.add('hidden');
    $('loadingText').classList.remove('hidden');
    const { data } = await ownerDb.auth.getSession();
    if (!data.session) return showLogin();
    if (!await load() && $('viewLogin').classList.contains('hidden')) {
        $('loadingText').classList.add('hidden');
        $('retryBtn').classList.remove('hidden');
    }
}

/* ---------- Tombol dan formulir ---------- */

$('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('loginBtn').disabled = true;
    const { error } = await ownerDb.auth.signInWithPassword({
        email: $('email').value.trim(), password: $('password').value
    });
    if (error) toast('Email atau password salah, atau koneksi bermasalah.', true);
    else {
        $('password').value = '';
        await load();
    }
    $('loginBtn').disabled = false;
});
$('modalForm').addEventListener('submit', event => {
    event.preventDefault();
    if (submitAction && !$('modalOk').disabled) submitAction();
});
$('modalCancel').addEventListener('click', () => $('modal').close());
$('detailClose').addEventListener('click', () => $('detail').close());
['modal', 'detail'].forEach(id => $(id).addEventListener('close', () => {
    if ($(id).contains($('toast'))) document.body.append($('toast'));
}));
$('modal').addEventListener('close', () => {
    submitAction = null;
    $('modalBody').replaceChildren(); // password tidak tertinggal di halaman
});
$('search').addEventListener('input', () => { pageNo = 1; renderContent(); });
$('refreshBtn').addEventListener('click', async () => {
    $('refreshBtn').disabled = true;
    if (await load()) toast('Data diperbarui.');
    $('refreshBtn').disabled = false;
});
$('retryBtn').addEventListener('click', start);
$('btnMenu').addEventListener('click', () => toggleSidebar(true));
$('btnCloseMenu').addEventListener('click', () => toggleSidebar(false));
$('sideBackdrop').addEventListener('click', () => toggleSidebar(false));
$('logoutBtn').addEventListener('click', async () => {
    await ownerDb.auth.signOut();
    showLogin();
});
window.addEventListener('hashchange', () => {
    const key = location.hash.slice(1);
    if (PAGES[key] && key !== page && !$('viewPanel').classList.contains('hidden')) switchPage(key);
});

if (PAGES[location.hash.slice(1)]) page = location.hash.slice(1);
start();
