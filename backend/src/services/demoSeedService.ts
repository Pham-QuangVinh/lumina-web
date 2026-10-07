import * as demoSeedModel from '../models/demoSeedModel.js';
import { env } from '../config/runtime.js';
import { db, one, stmt, hashPassword } from '../middleware/security.js';
export const permissionNames = ['product.view', 'product.create', 'product.edit', 'product.delete', 'category.view', 'category.manage', 'inventory.view', 'inventory.edit', 'order.view', 'order.create', 'order.edit', 'customer.view', 'customer.manage', 'supplier.view', 'supplier.manage', 'employee.view', 'employee.manage', 'user.manage', 'role.manage', 'report.view', 'notification.view', 'notification.manage', 'activity.view'];
export const defaults: Record<string, string[]> = { Admin: permissionNames, Employee: ['product.view', 'category.view', 'inventory.view', 'inventory.edit', 'order.view', 'order.create', 'order.edit', 'customer.view', 'notification.view'], Guest: ['product.view', 'notification.view'] };
let seeding: Promise<void> | null = null;
export async function ensureSeed() { if (await demoSeedModel.ensureSeedQuery1())
    return; if (!seeding)
    seeding = seed().finally(() => { seeding = null; }); await seeding; }
async function seed() {
    if (!env.DEMO_PASSWORD)
        throw new Error('DEMO_PASSWORD not configured');
    const password = await hashPassword(env.DEMO_PASSWORD);
    const statements: any[] = [];
    for (let i = 0; i < 3; i++)
        statements.push(demoSeedModel.seedQuery1(i + 1, ['Admin', 'Employee', 'Guest'][i]));
    permissionNames.forEach((p, i) => statements.push(demoSeedModel.seedQuery2(i + 1, p)));
    Object.entries(defaults).forEach(([r, ps]) => ps.forEach(p => statements.push(demoSeedModel.seedQuery3(['Admin', 'Employee', 'Guest'].indexOf(r) + 1, permissionNames.indexOf(p) + 1))));
    const names = ['Nguyá»…n Minh Anh', 'Tráº§n HoÃ ng Nam', 'LÃª Tháº£o Linh', 'Pháº¡m Äá»©c Huy'];
    names.forEach((name, i) => statements.push(demoSeedModel.seedQuery4(i + 1, name, ['admin', 'employee01', 'employee02', 'employee03'][i] + '@lumina.vn', '090123456' + i, ['Management', 'Sales', 'Warehouse', 'Marketing'][i], ['GiÃ¡m Ä‘á»‘c váº­n hÃ nh', 'ChuyÃªn viÃªn bÃ¡n hÃ ng', 'Quáº£n lÃ½ kho', 'ChuyÃªn viÃªn marketing'][i], '2025-08-01', 'Active', 'Quáº­n 1, TP. Há»“ ChÃ­ Minh')));
    ['admin', 'employee01', 'employee02', 'employee03', 'guest01', 'guest02'].forEach((username, i) => { statements.push(demoSeedModel.seedQuery5(i + 1, i < 4 ? names[i] : ['Äáº·ng Thu HÃ ', 'VÃµ Thanh TÃ¹ng'][i - 4], username, username + '@lumina.vn', '090123456' + i, i < 4 ? i + 1 : null, password, 'Active')); statements.push(demoSeedModel.seedQuery6(i + 1, i === 0 ? 1 : i < 4 ? 2 : 3)); });
    ['Ão', 'Quáº§n', 'VÃ¡y', 'GiÃ y', 'TÃºi xÃ¡ch', 'Phá»¥ kiá»‡n'].forEach((name, i) => statements.push(demoSeedModel.seedQuery7(i + 1, name, 'Bá»™ sÆ°u táº­p ' + name.toLowerCase() + ' LUMINA')));
    ['An PhÆ°á»›c Textile', 'SÃ i GÃ²n Denim', 'Maison Accessories', 'Viá»‡t Shoes', 'Linen Studio'].forEach((name, i) => statements.push(demoSeedModel.seedQuery8(i + 1, name, ['Nguyá»…n HoÃ i', 'Tráº§n PhÃºc', 'LÃª Minh', 'VÃµ An', 'Pháº¡m Lan'][i], '0283820010' + i, 'contact' + i + '@supplier.vn', 'TP. Há»“ ChÃ­ Minh', 'Active')));
    const products: any[] = [['Oversized T-Shirt', 1, 350000, 'Cotton má»m, phom rá»™ng thoáº£i mÃ¡i.'], ['Classic Polo', 1, 490000, 'Polo cá»• báº», váº£i pique thoÃ¡ng mÃ¡t.'], ['Linen Shirt', 1, 650000, 'SÆ¡ mi linen tá»± nhiÃªn, nháº¹ vÃ  thoÃ¡ng.'], ['Straight Jeans', 2, 790000, 'Denim xanh, phom á»‘ng Ä‘á»©ng.'], ['Cargo Pants', 2, 690000, 'Quáº§n cargo tÃºi há»™p tiá»‡n dá»¥ng.'], ['Midi Dress', 3, 990000, 'VÃ¡y midi thanh lá»‹ch, tÃ´n dÃ¡ng.'], ['Leather Jacket', 1, 1890000, 'Ão khoÃ¡c da phong cÃ¡ch hiá»‡n Ä‘áº¡i.'], ['Running Sneakers', 4, 1290000, 'GiÃ y nháº¹, Ä‘áº¿ Ä‘Ã n há»“i linh hoáº¡t.'], ['Leather Handbag', 5, 1590000, 'TÃºi da, thiáº¿t káº¿ tá»‘i giáº£n.'], ['Baseball Cap', 6, 250000, 'NÃ³n cotton thÃªu logo LUMINA.'], ['Ribbed Tank Top', 1, 290000, 'Ão ba lá»— gÃ¢n, dá»… phá»‘i Ä‘á»“.'], ['Wide Leg Trousers', 2, 850000, 'Quáº§n á»‘ng rá»™ng, cháº¥t liá»‡u má»m.'], ['Pleated Skirt', 3, 750000, 'ChÃ¢n vÃ¡y xáº¿p ly thanh lá»‹ch.'], ['Canvas Sneakers', 4, 690000, 'GiÃ y canvas cho má»—i ngÃ y.'], ['Mini Crossbody Bag', 5, 890000, 'TÃºi Ä‘eo chÃ©o nhá» gá»n.'], ['Silk Scarf', 6, 390000, 'KhÄƒn lá»¥a há»a tiáº¿t tinh táº¿.'], ['Knit Cardigan', 1, 890000, 'Cardigan dá»‡t kim má»m máº¡i.'], ['Denim Shorts', 2, 450000, 'Quáº§n short denim nÄƒng Ä‘á»™ng.'], ['Summer Dress', 3, 890000, 'VÃ¡y mÃ¹a hÃ¨ nháº¹ nhÃ ng.'], ['Leather Belt', 6, 450000, 'Tháº¯t lÆ°ng da, khÃ³a kim loáº¡i.']];
    products.forEach(([name, cat, price, description], i) => { statements.push(demoSeedModel.seedQuery9(i + 1, name, 'LM-' + String(i + 1).padStart(4, '0'), description, cat, price, Math.round(price * .55), i % 5 + 1, 'Active')); ['M', 'L', 'XL'].forEach((size, j) => { let id = i * 3 + j + 1; statements.push(demoSeedModel.seedQuery10(id, i + 1, 'LM-' + String(i + 1).padStart(4, '0') + '-' + size, size, ['Black', 'Beige', 'Navy'][j])); statements.push(demoSeedModel.seedQuery11(id, i < 4 ? 3 + j : 25 + (i * 7 + j) % 60)); statements.push(demoSeedModel.seedQuery12(id, id, 'Stock In', i < 4 ? 3 + j : 25 + (i * 7 + j) % 60, 1, 'Nháº­p tá»“n kho Ä‘áº§u ká»³')); }); });
    ['Nguyá»…n Ngá»c Mai', 'Tráº§n Gia Báº£o', 'LÃª Minh ChÃ¢u', 'Pháº¡m HoÃ ng Long', 'VÃµ Thu Trang', 'Äáº·ng Háº£i Anh', 'BÃ¹i KhÃ¡nh Linh', 'Äá»— Nháº­t Minh', 'Há»“ PhÆ°Æ¡ng Tháº£o', 'DÆ°Æ¡ng Tuáº¥n Kiá»‡t'].forEach((name, i) => statements.push(demoSeedModel.seedQuery13(i + 1, name, 'customer' + (i + 1) + '@example.com', '091234560' + i, ['Quáº­n 1', 'Quáº­n 3', 'BÃ¬nh Tháº¡nh', 'Thá»§ Äá»©c'][i % 4] + ', TP. Há»“ ChÃ­ Minh')));
    for (let i = 0; i < 15; i++) {
        const product = products[i % products.length], quantity = i % 3 + 1;
        const date = new Date();
        date.setMonth(date.getMonth() - Math.floor(i / 3));
        date.setDate(Math.max(1, date.getDate() - i % 3));
        const stamp = date.toISOString().slice(0, 19).replace('T', ' ');
        statements.push(demoSeedModel.seedQuery14(i + 1, 'LM-2026-' + String(1001 + i), i % 10 + 1, product[2] * quantity, ['Bank Transfer', 'Cash', 'Card'][i % 3], i < 3 ? 'Unpaid' : 'Paid', ['Pending', 'Processing', 'Shipped', 'Completed', 'Completed'][i % 5], 2, stamp));
        statements.push(demoSeedModel.seedQuery15(i + 1, i + 1, i * 3 + 1, quantity, product[2]));
    }
    [['Bá»™ sÆ°u táº­p Thu / ÄÃ´ng 2026', 'Cáº­p nháº­t lookbook má»›i vÃ  chuáº©n bá»‹ trÆ°ng bÃ y bá»™ sÆ°u táº­p Thu / ÄÃ´ng.', 'All'], ['Kiá»ƒm kÃª kho cuá»‘i thÃ¡ng', 'Kho sáº½ kiá»ƒm kÃª vÃ o ngÃ y 30. Vui lÃ²ng hoÃ n táº¥t cÃ¡c phiáº¿u xuáº¥t nháº­p trÆ°á»›c 17:00.', 'Employee'], ['ChÃ o má»«ng Ä‘áº¿n LUMINA', 'KhÃ¡m phÃ¡ danh má»¥c sáº£n pháº©m vÃ  cÃ¡c thÃ´ng bÃ¡o ná»™i bá»™ táº¡i workspace.', 'Guest'], ['Sáº£n pháº©m sáº¯p háº¿t hÃ ng', 'Oversized T-Shirt, Classic Polo vÃ  Linen Shirt cáº§n bá»• sung tá»“n kho.', 'Admin']].forEach(([title, message, audience], i) => statements.push(demoSeedModel.seedQuery16(i + 1, title, message, audience)));
    statements.push(demoSeedModel.seedQuery17());
    statements.push(demoSeedModel.seedQuery18());
    await db().batch(statements);
}

