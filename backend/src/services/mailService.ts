import nodemailer from 'nodemailer';
import { config } from '../config/runtime.js';
export async function sendResetEmail(email:string, token:string) {
  if(!process.env.SMTP_HOST || !process.env.SMTP_FROM) return false;
  const transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT || 587),secure:process.env.SMTP_SECURE==='true',auth:process.env.SMTP_USER ? {user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD} : undefined});
  const link=new URL('/?reset='+token,config.origin).href;
  await transport.sendMail({from:process.env.SMTP_FROM,to:email,subject:'LUMINA â€” Äáº·t láº¡i máº­t kháº©u',text:'LiÃªn káº¿t cÃ³ hiá»‡u lá»±c 15 phÃºt vÃ  chá»‰ dÃ¹ng má»™t láº§n: '+link+'\nNáº¿u báº¡n khÃ´ng yÃªu cáº§u, hÃ£y bá» qua email nÃ y.'});
  return true;
}

