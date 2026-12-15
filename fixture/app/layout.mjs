// The page shell every Live Sessions page shares: title, styles, and the
// header navigation.
export const layout = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title} · Live Sessions</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#f6f4ef;color:#1d1a26}
header{padding:16px 28px;background:#2b2440;color:#fff;display:flex;gap:18px;align-items:center}
header a{color:#d9d1f5}main{max-width:720px;margin:32px auto;padding:0 20px}
.card{background:#fff;border:1px solid #ddd6c8;border-radius:12px;padding:18px 20px;margin-bottom:14px}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #5135b2;background:#5135b2;color:#fff;cursor:pointer}
button[disabled]{opacity:.5;cursor:not-allowed}.muted{color:#6f6879}.banner{padding:10px 12px;border-radius:8px;background:#fdf4f2;border:1px solid #e3b4ad;color:#9d2828;margin-top:10px}
.ok{background:#f4faf5;border-color:#a9d5b5;color:#2f7a48}label{display:block;margin:10px 0 4px}input{font:inherit;padding:8px;border:1px solid #bbb;border-radius:8px;width:100%}
[hidden]{display:none!important}
</style></head><body>
<header><strong>Live Sessions</strong><a href="/sessions">Sessions</a><a href="/sessions/live">Live</a><a href="/sessions/new">New</a></header>
<main>${body}</main></body></html>`;
