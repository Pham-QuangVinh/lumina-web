import * as authModel from '../models/authModel.js';
import { env } from '../config/runtime.js';
import { sendResetEmail } from './mailService.js';
import { z } from 'zod';
import { AppError, one, run, db, stmt, digest, random, hashPassword, verifyPassword, throttle, audit, ip, startSession, currentUser, safeUser, csrf } from '../middleware/security.js';
import { parse, password, registerSchema } from './validation.js';
export async function auth(req: Request, action: string, data: any, user: any) {
    csrf(req, action === 'logout' || action === 'change-password' ? user : null);
    if (action === 'login') {
        const d = parse(z.object({ login: z.string().min(1).max(150), password: z.string().max(128), remember: z.boolean().optional() }), data);
        const u = await authModel.authQuery1(d.login, d.login);
        const fallback = 'pbkdf2_sha256:600000:' + '0'.repeat(64) + ':' + '0'.repeat(64);
        const valid = await verifyPassword(d.password, u?.password_hash || fallback);
        if (u?.locked_until > Date.now())
            throw new AppError(429, 'TÃ i khoáº£n táº¡m khÃ³a. Thá»­ láº¡i sau 15 phÃºt.');
        if (!u || !valid) {
            await audit(req,u?.id || null,'LOGIN_FAILED','Session');
            if (u)
                await authModel.authQuery2(Date.now() + 900000, u.id);
            throw new AppError(401, 'Email hoáº·c máº­t kháº©u khÃ´ng chÃ­nh xÃ¡c.');
        }
        if (u.status !== 'Active')
            throw new AppError(403, 'TÃ i khoáº£n Ä‘ang chá» duyá»‡t, bá»‹ khÃ³a hoáº·c Ä‘Ã£ ngá»«ng hoáº¡t Ä‘á»™ng.');
        await authModel.authQuery3(u.id);
        if(u.password_hash.split(':').length===2) await authModel.upgradePasswordHash(await hashPassword(d.password),u.id);
        const s = await startSession(req, u.id, !!d.remember);
        await audit(req, u.id, 'LOGIN', 'Session');
        return { body: { ok: true }, cookie: s.cookie };
    }
    if (action === 'register') {
        const d = parse(registerSchema, data);
        if (await authModel.authQuery4(d.email, d.username))
            throw new AppError(409, 'Email hoáº·c username Ä‘Ã£ tá»“n táº¡i.');
        const hash = await hashPassword(d.password);
        const result = await authModel.authQuery5(d.name, d.username.toLowerCase(), d.email, d.phone, hash, 'Pending');
        const id = Number(result.meta.last_row_id);
        await authModel.authQuery6(id);
        await audit(req, id, 'REGISTER', 'Pending account');
        await authModel.authQuery7(d.username + ' Ä‘Ã£ Ä‘Äƒng kÃ½.');
        return { body: { message: 'ÄÄƒng kÃ½ thÃ nh cÃ´ng. TÃ i khoáº£n Guest Ä‘ang chá» Admin duyá»‡t.' } };
    }
    if (action === 'forgot') {
        const d = parse(z.object({ email: z.string().email() }), data);
        const u = await authModel.authQuery8(d.email);
        let resetUrl;
        if (u) {
            const token = random();
            await authModel.authQuery9(await digest(token), u.id, Date.now() + 900000);
            if (env.DEMO_MODE === 'true')
                resetUrl = '/?reset=' + token;
            else if(process.env.SMTP_HOST) await sendResetEmail(d.email,token);
        }
        return { body: { message: 'Náº¿u email tá»“n táº¡i, hÆ°á»›ng dáº«n Ä‘áº·t láº¡i máº­t kháº©u sáº½ Ä‘Æ°á»£c gá»­i. LiÃªn káº¿t cÃ³ hiá»‡u lá»±c 15 phÃºt. Náº¿u chÆ°a cáº¥u hÃ¬nh email, hÃ£y liÃªn há»‡ Admin Ä‘á»ƒ Ä‘áº·t láº¡i máº­t kháº©u.', resetUrl: resetUrl?.replace('/ ?', '/?') } };
    }
    if (action === 'reset') {
        const d = parse(z.object({ token: z.string().length(64), password, confirm: z.string() }).refine(v => v.password === v.confirm, { message: 'Máº­t kháº©u xÃ¡c nháº­n khÃ´ng trÃ¹ng khá»›p' }), data);
        const tokenHash = await digest(d.token);
        const t = await authModel.authQuery10(tokenHash, Date.now());
        if (!t)
            throw new AppError(400, 'LiÃªn káº¿t khÃ´ng há»£p lá»‡ hoáº·c Ä‘Ã£ háº¿t háº¡n.');
        const result = await db().batch([authModel.authQuery11(await hashPassword(d.password), t.user_id, tokenHash, Date.now()), authModel.authQuery12(t.user_id), authModel.authQuery13(t.user_id)]);
        if (!result[0].meta.changes)
            throw new AppError(400, 'LiÃªn káº¿t Ä‘Ã£ Ä‘Æ°á»£c sá»­ dá»¥ng.');
        await audit(req, t.user_id, 'RESET_PASSWORD', 'Account');
        return { body: { message: 'ÄÃ£ Ä‘á»•i máº­t kháº©u. Báº¡n cÃ³ thá»ƒ Ä‘Äƒng nháº­p.' } };
    }
    if (!user)
        throw new AppError(401, 'Vui lÃ²ng Ä‘Äƒng nháº­p.');
    if (action === 'logout') {
        await authModel.authQuery14(user.token_hash);
        await audit(req, user.id, 'LOGOUT', 'Session');
        return { body: { ok: true }, cookie: 'lumina_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (new URL(req.url).protocol === 'https:' ? '; Secure' : '') };
    }
    if (action === 'change-password') {
        const d = parse(z.object({ old_password: z.string(), password, confirm: z.string() }).refine(v => v.password === v.confirm, { message: 'Máº­t kháº©u xÃ¡c nháº­n khÃ´ng trÃ¹ng khá»›p' }), data);
        const u = await authModel.authQuery15(user.id);
        if (!await verifyPassword(d.old_password, u.password_hash))
            throw new AppError(400, 'Máº­t kháº©u hiá»‡n táº¡i khÃ´ng chÃ­nh xÃ¡c.');
        await db().batch([authModel.authQuery16(await hashPassword(d.password), user.id), authModel.authQuery17(user.id, user.token_hash)]);
        await audit(req, user.id, 'CHANGE_PASSWORD', 'Account');
        return { body: { message: 'ÄÃ£ Ä‘á»•i máº­t kháº©u vÃ  káº¿t thÃºc cÃ¡c phiÃªn khÃ¡c.' } };
    }
    throw new AppError(404, 'KhÃ´ng tÃ¬m tháº¥y chá»©c nÄƒng.');
}

