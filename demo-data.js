/* Data shown in the prototype only. Replace this module with database services later. */
const defaultShops = [
  { id: 'tripoli', name: 'طرابلس', label: 'النور للأقمشة — طرابلس', warehouseId: 'wh-tripoli', active: true },
  { id: 'sabrata', name: 'صبراتة', label: 'النور للأقمشة — صبراتة', warehouseId: 'wh-sabrata', active: true },
  { id: 'jmail1', name: 'الجميل — محل 1', label: 'النور للأقمشة — الجميل (محل 1)', warehouseId: 'wh-jmail', active: true },
  { id: 'jmail2', name: 'الجميل — محل 2', label: 'النور للأقمشة — الجميل (محل 2)', warehouseId: 'wh-jmail', active: true }
];

const defaultWarehouses = [
  { id: 'wh-tripoli', name: 'مخزن طرابلس', city: 'طرابلس', active: true },
  { id: 'wh-sabrata', name: 'مخزن صبراتة', city: 'صبراتة', active: true },
  { id: 'wh-jmail', name: 'مخزن الجميل المشترك', city: 'الجميل', active: true }
];

let savedConfig = null;
try { savedConfig = JSON.parse(localStorage.getItem('alnoor-config-v1') || 'null'); } catch { savedConfig = null; }

const shops = Array.isArray(savedConfig?.shops) ? savedConfig.shops : defaultShops;
const warehouses = Array.isArray(savedConfig?.warehouses) ? savedConfig.warehouses : defaultWarehouses;

window.AlnoorDemo = {
  shops,
  warehouses,
  dashboard: {
    all: ['إليك ملخص أداء محلات النور اليوم', '12٬480', '8٬220', '2٬960'],
    tripoli: ['ملخص محل النور للأقمشة — طرابلس', '5٬860', '3٬800', '1٬300'],
    sabrata: ['ملخص محل النور للأقمشة — صبراتة', '3٬920', '2٬500', '940'],
    jmail1: ['ملخص محل النور للأقمشة — الجميل (محل 1)', '1٬500', '1٬000', '310'],
    jmail2: ['ملخص محل النور للأقمشة — الجميل (محل 2)', '1٬200', '920', '410']
  },
  products: [
    { id: 'p1', name: 'قماش كتان فاخر', code: 'LN-204', color: 'اللون 04 · بيج رملي', unit: 'متر', price: 28, stock: { 'wh-tripoli': 46.5, 'wh-sabrata': 34, 'wh-jmail': 21 }, swatch: 'linear-gradient(135deg,#e8ded3,#cbb9aa)' },
    { id: 'p2', name: 'قماش ستائر جاكار', code: 'C100', color: 'اللون 12 · عاجي', unit: 'متر', price: 42, stock: { 'wh-tripoli': 31, 'wh-sabrata': 18.5, 'wh-jmail': 26 }, swatch: 'linear-gradient(135deg,#f7f3ed,#ddd4c8)' },
    { id: 'p3', name: 'قماش مخمل ناعم', code: 'VL-031', color: 'اللون 07 · عنابي', unit: 'متر', price: 36, stock: { 'wh-tripoli': 22.8, 'wh-sabrata': 14, 'wh-jmail': 19.5 }, swatch: 'linear-gradient(135deg,#8a536b,#612742)' },
    { id: 'p4', name: 'إكسسوار ستائر', code: 'AC-110', color: 'قطعة', unit: 'قطعة', price: 12, stock: { 'wh-tripoli': 84, 'wh-sabrata': 41, 'wh-jmail': 37 }, swatch: 'linear-gradient(135deg,#d9c8a9,#a98e62)' }
  ],
  veronaVariants: Array.from({ length: 24 }, (_, n) => ({
    id: `v${String(n + 1).padStart(2, '0')}`,
    name: '2714 - فيرونا',
    code: '2714',
    color: `اللون ${String(n + 1).padStart(2, '0')}`,
    unit: 'متر',
    price: 44,
    stock: {
      'wh-tripoli': +(18.3 + (n * 7 % 23)).toFixed(1),
      'wh-sabrata': +(12.5 + (n * 5 % 19)).toFixed(1),
      'wh-jmail': +(9.8 + (n * 9 % 17)).toFixed(1)
    },
    swatch: `linear-gradient(135deg,hsl(${(n * 31 + 12) % 360} 22% 88%),hsl(${(n * 31 + 12) % 360} 34% 64%))`
  })),
  invoices: [
    { id: 'TR-2084', customer: 'سالم علي', customerId: 'c1', store: 'tripoli', saleDate: '2026-12-21', total: 100, paid: 0, payments: [] },
    { id: 'SB-1142', customer: 'هدى مفتاح', customerId: 'c2', store: 'sabrata', saleDate: '2026-12-20', total: 540, paid: 200, payments: [{ amount: 200, date: '2026-12-20', method: 'بطاقة' }] },
    { id: 'JM-0927', customer: 'مريم فرج', customerId: 'c3', store: 'jmail1', saleDate: '2026-12-19', total: 320, paid: 100, payments: [{ amount: 100, date: '2026-12-21', method: 'نقد' }] }
  ],
  customers: [
    { id: 'c1', name: 'سالم علي', phone: '091-000-1001', area: 'طرابلس', store: 'tripoli', marketer: 'مسوق تجريبي 1', termDays: 30, notes: 'عميل أقمشة ستائر', status: 'active' },
    { id: 'c2', name: 'هدى مفتاح', phone: '092-000-2002', area: 'صبراتة', store: 'sabrata', marketer: 'مسوق تجريبي 2', termDays: 14, notes: '', status: 'active' },
    { id: 'c3', name: 'مريم فرج', phone: '094-000-3003', area: 'الجميل', store: 'jmail1', marketer: 'مسوق تجريبي 1', termDays: 0, notes: '', status: 'active' }
  ],
  dailyReceipts: [],
  cashRegisters: { tripoli: { open: true, opening: 300, openedAt: '2026-12-22 09:00', employee: 'محمد سالم' } },
  cashExpenses: [],
  cashSessions: [],
  expenseCategories: ['نقل وتوصيل', 'مصاريف لوجستية', 'صيانة'],
  transfers: [],
  intershopCashSettlements: [],
  suppliers: [
    { id: 'sup1', name: 'مؤسسة الهدى للنسيج', phone: '091-000-4100', city: 'طرابلس', store: 'tripoli', notes: '', active: true },
    { id: 'sup2', name: 'شركة ألوان المتوسط', phone: '092-000-5200', city: 'مصراتة', store: 'sabrata', notes: '', active: true }
  ],
  supplierBills: [],
  supplierPayments: []
};
