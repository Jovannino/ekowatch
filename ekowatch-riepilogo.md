# Riepilogo Attività Ekowatch applicazione mobile Frontend (PWA)

## Struttura del Progetto

- **Frontend Web**
  - Cartella principale: `ekowatch-package/`
  - File principali: `App.jsx`, `main.jsx`, `vite.config.js`, `index.html`
  - Public: `public/manifest.json`, `public/sw.js`
- **Backend**
  - Non risulta presente un backend dedicato nella struttura attuale.
  - File di API locale: `src/api.js`
- **App Mobile**
  - Non risulta una cartella o progetto mobile nativo (es. React Native, Flutter) nella struttura attuale.

## Link Utili

### Frontend
- Avvio locale (da `ekowatch-package/`):
  - `npm install`
  - `npm run dev`
  - Accesso: [http://localhost:5173](http://localhost:5173) (porta predefinita Vite)

### Backend
- Nessun backend dedicato rilevato. Tutte le API sembrano essere gestite localmente.

## Condivisione App Mobile per Test

Se la "app mobile" è una PWA (Progressive Web App):
1. **Distribuzione come PWA**:
   - Pubblica il sito online (es. su Vercel, Netlify, Firebase Hosting).
   - Gli utenti possono aggiungere la web app alla schermata home tramite il browser mobile.
2. **Test su dispositivi reali**:
   - Fornisci il link pubblico agli utenti tester.
   - Gli utenti aprono il link dal browser mobile e selezionano "Aggiungi a schermata Home".

Se invece hai una vera app nativa (non presente nella struttura attuale):
- **Android**: genera un APK e condividilo via link, email, o servizi come Google Drive/TestFairy.
- **iOS**: usa TestFlight (richiede pubblicazione tramite Apple Developer).

> **Nota:** Se vuoi pubblicare la PWA, ti aiuto a generare la build e a suggerire servizi di hosting.

---

**Aggiorna questo file se vengono aggiunte nuove funzionalità o link.**
