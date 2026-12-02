# 🚀 Easy GitHub Guide for SMES App

We have created automatic scripts to make GitHub easy. You do not need to type commands manually.

## 🟢 Step 1: First Time Setup
1. Create a new repository on [GitHub.com](https://github.com/new).
2. Copy the **HTTPS URL** (e.g., `https://github.com/username/repo.git`).
3. Double-click the file **`1-setup-github.bat`** in your project folder.
4. Paste the URL when asked and press Enter.

## 🟡 Step 2: Saving Changes (Daily)
Whenever you change the code and want to save it:
1. Double-click **`2-update-code.bat`**.
2. Type a short message (like "Changed color") and press Enter.
3. Done! Your code is updated on GitHub.

## 🟠 Step 3: Publish Live Website
To make your website viewable by others:
1. Double-click **`3-deploy-website.bat`**.
2. Wait for it to finish.
3. Your website will be live at: `https://YOUR_USERNAME.github.io/YOUR_REPO_NAME/`

---

### ⚠️ Important Fix for "Sign In" Error
If you see **"This domain is not authorized"** error when logging in:
1. Go to [Firebase Console](https://console.firebase.google.com/).
2. Select your project -> **Authentication** -> **Settings**.
3. Click **Authorized Domains**.
4. Add your website domain: `your-username.github.io`.
