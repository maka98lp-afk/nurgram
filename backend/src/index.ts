import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { z } from 'zod';

const prisma = new PrismaClient();
const app = express();
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' } });
const secret = process.env.JWT_SECRET || 'unsafe-dev-secret-change-me';
const tokens = (id:string) => jwt.sign({ sub:id }, secret, { expiresIn:'7d' });
async function auth(req:any,res:any,next:any) {
  try {
    const raw = req.headers.authorization?.replace(/^Bearer /,'');
    const payload:any = jwt.verify(raw, secret);
    req.userId = payload.sub; next();
  } catch { res.status(401).json({error:'Требуется вход'}); }
}
app.get('/api/health', (_req,res) => res.json({ok:true, service:'Nurgram API'}));

const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/,'Введите номер в международном формате, например +998901234567');
app.post('/api/auth/request-code', async (req,res) => {
  const parsed = phoneSchema.safeParse(req.body.phone);
  if (!parsed.success) return res.status(400).json({error:parsed.error.issues[0].message});
  const phone = parsed.data;
  const code = String(Math.floor(100000 + Math.random()*900000));
  const codeHash = await bcrypt.hash(code,10);
  await prisma.otp.deleteMany({where:{phone}});
  await prisma.otp.create({data:{phone,codeHash,expiresAt:new Date(Date.now()+5*60*1000)}});
  if (process.env.OTP_DEV_MODE === 'true') console.log(`[Nurgram DEV OTP] ${phone}: ${code}`);
  res.json({ok:true,message:'Код отправлен. В режиме разработки проверьте консоль backend.'});
});
app.post('/api/auth/verify-code', async (req,res) => {
  const parsed = z.object({phone:phoneSchema,code:z.string().length(6)}).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({error:'Проверьте номер и шестизначный код'});
  const otp = await prisma.otp.findFirst({where:{phone:parsed.data.phone},orderBy:{createdAt:'desc'}});
  if (!otp || otp.expiresAt < new Date() || !(await bcrypt.compare(parsed.data.code,otp.codeHash)))
    return res.status(400).json({error:'Неверный или просроченный код'});
  await prisma.otp.deleteMany({where:{phone:parsed.data.phone}});
  const user = await prisma.user.upsert({where:{phone:parsed.data.phone},update:{},create:{phone:parsed.data.phone}});
  res.json({token:tokens(user.id),user});
});
app.get('/api/me',auth,async(req:any,res)=>res.json(await prisma.user.findUnique({where:{id:req.userId}})));
app.patch('/api/me',auth,async(req:any,res)=>{
  const data=z.object({name:z.string().min(1).max(60).optional(),username:z.string().regex(/^[a-zA-Z0-9_]{3,24}$/).optional(),bio:z.string().max(160).optional()}).safeParse(req.body);
  if(!data.success)return res.status(400).json({error:'Некорректные данные профиля'});
  try { res.json(await prisma.user.update({where:{id:req.userId},data:data.data})); }
  catch { res.status(409).json({error:'Этот username уже занят'}); }
});
app.get('/api/conversations',auth,async(req:any,res)=>{
  const rows=await prisma.membership.findMany({where:{userId:req.userId},include:{conversation:{include:{members:{include:{user:true}},messages:{take:1,orderBy:{createdAt:'desc'},include:{user:true}}}}}});
  res.json(rows.map(x=>x.conversation));
});
app.post('/api/conversations/direct',auth,async(req:any,res)=>{
  const target=await prisma.user.findFirst({where:{OR:[{username:String(req.body.username||'').replace(/^@/,'')},{phone:req.body.phone||'__none__'}]}});
  if(!target)return res.status(404).json({error:'Пользователь не найден'});
  if(target.id===req.userId)return res.status(400).json({error:'Нельзя начать диалог с собой'});
  const existing=await prisma.conversation.findFirst({where:{isGroup:false,members:{every:{userId:{in:[req.userId,target.id]}}},AND:[{members:{some:{userId:req.userId}}},{members:{some:{userId:target.id}}}]}});
  const conversation=existing || await prisma.conversation.create({data:{members:{create:[{userId:req.userId},{userId:target.id}]}}});
  res.json(conversation);
});
app.get('/api/conversations/:id/messages',auth,async(req:any,res)=>{
  const member=await prisma.membership.findFirst({where:{conversationId:req.params.id,userId:req.userId}});
  if(!member)return res.status(403).json({error:'Нет доступа'});
  const messages=await prisma.message.findMany({where:{conversationId:req.params.id},orderBy:{createdAt:'asc'},take:100,include:{user:{select:{id:true,name:true,username:true}}}});
  res.json(messages);
});
app.post('/api/conversations/:id/messages',auth,async(req:any,res)=>{
  const text=String(req.body.text||'').trim();
  if(!text||text.length>4000)return res.status(400).json({error:'Сообщение должно содержать от 1 до 4000 символов'});
  const member=await prisma.membership.findFirst({where:{conversationId:req.params.id,userId:req.userId}});
  if(!member)return res.status(403).json({error:'Нет доступа'});
  const message=await prisma.message.create({data:{text,userId:req.userId,conversationId:req.params.id},include:{user:{select:{id:true,name:true,username:true}}}});
  io.to(req.params.id).emit('message:new',message); res.json(message);
});
io.use(async(socket,next)=>{
  try { const p:any=jwt.verify(String(socket.handshake.auth.token),secret); (socket as any).userId=p.sub; next(); }
  catch { next(new Error('Unauthorized')); }
});
io.on('connection',socket=>{
  socket.on('conversation:join',async(id:string)=>{
    const ok=await prisma.membership.findFirst({where:{conversationId:id,userId:(socket as any).userId}});
    if(ok)socket.join(id);
  });
});
const port=Number(process.env.PORT||3001);
httpServer.listen(port,()=>console.log(`Nurgram API listening on http://localhost:${port}`));
