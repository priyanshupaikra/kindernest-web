export interface ReceiptData {
  school: string;
  className: string;
  student: string;
  parent: string;
  amountRupees: number;
  paidAt: string; // ISO
  mode: 'ONLINE' | 'OFFLINE';
  method: string;
  receiptNo: string;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Colourful, print-ready receipt. Rendered in an iframe; "Download PDF" prints it (Save as PDF). */
export function buildReceiptHtml(r: ReceiptData): string {
  const modeText =
    r.mode === 'OFFLINE'
      ? `Offline${r.method && r.method !== 'ONLINE' ? ` (${r.method.charAt(0)}${r.method.slice(1).toLowerCase()})` : ''}`
      : 'Online';
  const when = new Date(r.paidAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const row = (k: string, v: string) => `<div class="row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(r.receiptNo)}</title>
<style>
@page{size:A4;margin:0}
*{box-sizing:border-box}
body{margin:0;font-family:'Nunito',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff7ec;color:#2a2150;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{position:relative;min-height:100vh;overflow:hidden}
.blob1{position:absolute;right:-60px;top:230px;width:200px;height:200px;border-radius:50%;background:#ede3ff}
.blob2{position:absolute;left:-70px;bottom:120px;width:220px;height:220px;border-radius:50%;background:#fee8a8}
.head{position:relative;background:#5b21b6;color:#fff;padding:38px 44px 26px;height:190px;display:flex;flex-direction:column;justify-content:space-between}
.brand{display:flex;align-items:center;gap:14px}
.logo{width:46px;height:46px;border-radius:15px;background:#ffc93c;color:#2a2150;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:26px}
.school{font-weight:800;font-size:21px}
.tag{font-size:9px;letter-spacing:3px;color:#ede3ff;font-weight:700}
.title{display:flex;justify-content:space-between;align-items:flex-end}
.title h1{margin:0;font-size:32px;font-weight:800;letter-spacing:1px}
.title span{font-size:12px;color:#ede3ff}
.strip{display:flex;height:9px}.strip i{display:block}
.body{position:relative;padding:30px 44px}
.amount{background:#fee8a8;border-radius:24px;padding:24px 28px;display:flex;justify-content:space-between;align-items:center}
.amount small{display:block;color:#5b5675;font-size:13px}
.amount strong{font-size:40px;font-weight:800}
.paid{background:#3cc9a0;color:#fff;font-weight:800;letter-spacing:3px;border-radius:999px;padding:10px 20px;font-size:14px}
.card{margin-top:22px;background:#fff;border:2px solid #ede3ff;border-radius:24px;padding:8px 26px}
.row{display:flex;justify-content:space-between;padding:13px 0;border-bottom:1px solid #ede3ff;font-size:14px}
.row:last-child{border-bottom:0}.row span{color:#5b5675}.row b{font-weight:800}
.thanks{text-align:center;margin-top:36px;color:#5b21b6;font-weight:800;font-size:19px}
.note{text-align:center;margin-top:6px;color:#5b5675;font-size:10px}
</style></head><body><div class="page"><div class="blob1"></div><div class="blob2"></div>
<div class="head"><div class="brand"><div class="logo">${esc((r.school[0] ?? 'K').toUpperCase())}</div>
<div><div class="school">${esc(r.school)}</div><div class="tag">LEARN · PLAY · GROW</div></div></div>
<div class="title"><h1>FEE RECEIPT</h1><span>No. ${esc(r.receiptNo)}</span></div></div>
<div class="strip"><i style="flex:5;background:#ffc93c"></i><i style="flex:3;background:#ff7a59"></i><i style="flex:2;background:#3cc9a0"></i></div>
<div class="body">
<div class="amount"><div><small>Amount paid</small><strong>₹${r.amountRupees.toLocaleString('en-IN')}</strong></div><div class="paid">PAID</div></div>
<div class="card">${row('Student', r.student)}${row('Class', r.className)}${row('Paid by', r.parent)}${row('Payment mode', modeText)}${row('Date', when)}</div>
<div class="thanks">Thank you for your payment!</div>
<div class="note">This is a computer-generated receipt and needs no signature.</div>
</div></div></body></html>`;
}
