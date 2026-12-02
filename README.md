# 📱 SMES Mobile Accounts (SMA)

A mobile-first Customer Relationship Management (CRM) and Accounts application designed for SMES Olagadam.

## ✨ Features
- **Customer Management**: Track balances, items taken, and contact details.
- **Smart Analytics**: Visual charts for call success rates, payment collection trends, and team performance.
- **AI Integration**:
  - **Gemini AI**: Generates polite payment reminder SMS in English/Tamil.
  - **Voice Recognition**: Update balances and notes using voice commands.
  - **Translation**: Auto-translate customer data to Tamil.
- **Excel Import**: Bulk import customer data from `.xlsx` files.
- **Cloud Sync**: Smart backup and sync features for team collaboration.
- **Secure Login**: Firebase Authentication (Google & Mobile OTP).

---

## 🚀 Quick Start (Local Development)

1.  **Install Dependencies**
    ```bash
    npm install
    ```

2.  **Configure Environment**
    - Create a `.env` file (or set system variables) for `API_KEY` (Gemini API).
    - Update `firebaseConfig.ts` with your Firebase Project keys.

3.  **Run the App**
    ```bash
    npm run dev
    ```

---

## ☁️ Deployment (GitHub Pages)

We have included automated scripts to make deployment easy.

### 1. Setup (One Time)
Double-click **`1-setup-github.bat`** and paste your GitHub Repository URL (e.g., `https://github.com/username/repo.git`).

### 2. Upload Changes
Whenever you make changes, double-click **`2-update-code.bat`**. This saves your code to GitHub.

### 3. Publish Website
To update the live link, double-click **`3-deploy-website.bat`**.

---

## ⚠️ Important Configuration

### Firebase Auth
For "Sign In" to work on the live website:
1. Go to [Firebase Console](https://console.firebase.google.com/).
2. Navigate to **Authentication** > **Settings** > **Authorized Domains**.
3. Add your GitHub domain: `your-username.github.io`.

### API Keys
Ensure `firebaseConfig.ts` has real keys. The default file contains placeholders.
