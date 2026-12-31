# Nurgram — MVP мессенджера

Рабочий стартовый проект: React + TypeScript + Tailwind frontend, Node.js/Express backend, PostgreSQL и Socket.IO.

## Запуск
1. Установите Node.js 20+ и Docker.
2. В корне проекта: `docker compose up -d db`
3. Backend: `cd backend && cp .env.example .env && npm install && npm run db:push && npm run dev`
4. Frontend в другом терминале: `cd frontend && npm install && npm run dev`
5. Откройте http://localhost:5173

Для локальной разработки OTP-код выводится в консоль backend (не используется реальная SMS-доставка). Для production подключите SMS-провайдера, задайте секреты и включите rate limiting/HTTPS.

## Реализовано в MVP
- Запрос одноразового кода и проверка OTP (dev-режим).
- Профиль пользователя с username.
- Список диалогов, создание личного диалога.
- Отправка/получение сообщений в реальном времени через Socket.IO.
- Хранение пользователей, OTP, диалогов и сообщений в PostgreSQL.
- Светлая/тёмная тема и адаптивная компоновка.

Это MVP-основа, а не готовая замена Telegram. Каналы, групповые роли, звонки, push, медиа-хранилище и production SMS требуют дальнейшей реализации и настройки инфраструктуры.
