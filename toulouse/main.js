// Point d'entrée Electron : ouvre une fenêtre plein écran avec le jeu.
const { app, BrowserWindow, Menu, shell } = require("electron");
const path = require("path");
const fs = require("fs");

// Premier lancement : reprend le jeton et les réglages du jeu de Bussy s'il est installé (simple copie).
function importBussySettings() {
  try {
    const from = path.join(app.getPath("appData"), "Promenade a Bussy", "Local Storage");
    const to = path.join(app.getPath("userData"), "Local Storage");
    if (!fs.existsSync(to) && fs.existsSync(from)) {
      fs.cpSync(from, to, { recursive: true, filter: (f) => path.basename(f) !== "LOCK" });
    }
  } catch (err) { console.warn("Réglages de Bussy non repris :", err.message); }
}
importBussySettings();

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    backgroundColor: "#0b1320",
    title: "Promenade à Toulouse",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  Menu.setApplicationMenu(null);
  win.maximize();
  win.loadFile(path.join(__dirname, "app", "index.html"));

  // Les liens externes (création du compte Cesium, etc.) s'ouvrent dans le navigateur.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });

  // F11 = plein écran, F12 = outils de développement (pour le dépannage).
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === "F12") {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
