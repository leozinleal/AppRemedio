# Meus Remédios: app de lembrete (iPhone)

O app é um site que vira app na tela de início do iPhone (PWA). O Supabase guarda os remédios e, a cada minuto, verifica se está na hora de mandar uma notificação.

Ela recebe 3 avisos por horário:
- o primeiro na hora do remédio;
- outro 10 minutos depois, se ainda não marcou "Tomei";
- o último 30 minutos depois, se ainda não marcou.

Para mudar esses tempos, edite `KINDS` em `supabase/functions/send-reminders/index.ts`.

Tudo usa planos gratuitos. Você vai precisar de um computador com **Node.js** instalado.

---

## 1. Criar o projeto no Supabase
1. Crie uma conta em https://supabase.com e um projeto novo. A região mais próxima é São Paulo.
2. Vá em **Authentication → Sign In / Providers** e ative **Allow anonymous sign-ins**.
   O app entra sozinho, sem pedir e-mail nem senha.
3. Abra **SQL Editor**, cole todo o conteúdo de `supabase/001_schema.sql` e clique em **Run**.

## 2. Gerar as chaves de notificação (VAPID)
No terminal do computador, rode:
```
npx web-push generate-vapid-keys
```
O comando mostra uma **Public Key** e uma **Private Key**. Guarde as duas.

## 3. Publicar a função que manda os avisos
No terminal, dentro desta pasta:
```
npx supabase login
npx supabase link --project-ref SEU-PROJETO
npx supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:seu@email.com CRON_SECRET=uma-senha-qualquer-longa
npx supabase functions deploy send-reminders --no-verify-jwt --use-api
```
`SEU-PROJETO` é o "Project ref", que fica em Settings → General.
`CRON_SECRET` pode ser qualquer senha. Ela só impede que outras pessoas chamem a função.

## 4. Ligar o relógio (a cada minuto)
1. Abra o arquivo `supabase/002_cron.sql`.
2. Troque `SEU-PROJETO` e `SUA-SENHA` (a mesma do `CRON_SECRET`).
3. Rode o arquivo no **SQL Editor**.

## 5. Configurar o app
Abra o arquivo `public/config.js` e preencha:
- `SUPABASE_URL` e `SUPABASE_ANON_KEY`: ficam em Settings → API, na chave **anon / public**;
- `VAPID_PUBLIC_KEY`: a Public Key do passo 2;
- `NOME`: o jeito como o app vai chamar ela, por exemplo "Oi, Amor!".

## 6. Colocar o site no ar
O jeito mais fácil:
1. Entre em https://app.netlify.com/drop.
2. Arraste a pasta **public** para a página.
3. O Netlify vai gerar um endereço `https://...netlify.app`. Ele precisa ser HTTPS para as notificações funcionarem.

Depois, em Site settings, você pode trocar o endereço para um nome mais bonito.

## 7. No iPhone dela (iOS 16.4 ou mais novo)
1. Abra o endereço no **Safari**.
2. Toque em **Compartilhar** e depois em **Adicionar à Tela de Início**.
3. Abra o app **pelo ícone novo**, não pelo Safari, e toque em **Ativar notificações**. Depois toque em **Permitir**.
4. Cadastre os remédios **dentro do app instalado**.

---

## Bom saber
- **Os dados ficam no app instalado.** Se ela apagar o ícone, perde a ligação com os remédios cadastrados e precisa cadastrar de novo. Se quiser, dá para adicionar login com e-mail depois.
- Para verificar se o relógio está rodando, veja os registros em **Edge Functions → send-reminders → Logs** no Supabase.
- O modo **Foco / Não Perturbe** do iPhone pode silenciar os avisos. Para evitar isso, coloque o app "Remédios" como exceção.
- Os horários usam sempre o horário de Brasília (`America/Sao_Paulo`).
- Os remédios, os horários e o que ela já tomou ficam no seu projeto do Supabase. Só o app dela consegue ler esses dados, porque as regras de acesso (RLS) estão ativadas.
