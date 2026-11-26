import { BrowserWindow, WebContentsView, session, shell } from 'electron';
import { ProviderId, PaneBounds, PaneStatus, ActivityEvent } from '../shared/types';
import { PROVIDERS } from '../shared/constants';
import { isUrlAllowedForProvider, isSafeExternalUrl } from '../shared/security';
import { AppStore } from './store';

interface PaneInstance {
  providerId: ProviderId;
  view: WebContentsView;
  isAttached: boolean;
  status: PaneStatus;
}

export class PaneManager {
  private mainWindow: BrowserWindow;
  private store: AppStore;
  private panes: Map<ProviderId, PaneInstance> = new Map();
  private onStatusChangeCallback?: (status: PaneStatus) => void;
  private onActivityCallback?: (event: ActivityEvent) => void;

  constructor(mainWindow: BrowserWindow, store: AppStore) {
    this.mainWindow = mainWindow;
    this.store = store;
  }

  public setCallbacks(
    onStatusChange: (status: PaneStatus) => void,
    onActivity: (event: ActivityEvent) => void
  ): void {
    this.onStatusChangeCallback = onStatusChange;
    this.onActivityCallback = onActivity;
  }

  private emitStatus(status: PaneStatus): void {
    if (this.onStatusChangeCallback) {
      this.onStatusChangeCallback(status);
    }
  }

  private emitActivity(type: any, message: string, details?: Record<string, unknown>): void {
    const act = this.store.addActivity(type, message, details);
    if (this.onActivityCallback) {
      this.onActivityCallback(act);
    }
  }

  private createPaneInstance(providerId: ProviderId): PaneInstance {
    const config = PROVIDERS[providerId];
    if (!config) {
      throw new Error(`Unknown provider: ${providerId}`);
    }

    // Isolated partition for session storage
    const providerSession = session.fromPartition(config.partition);

    // Modern Chrome User-Agent sanitization (removes "Electron/X.Y.Z" to ensure standard compatibility)
    try {
      const rawUa = providerSession.getUserAgent();
      if (rawUa.includes('Electron/')) {
        const cleanUa = rawUa.replace(/Electron\/[0-9.]+\s?/g, '');
        providerSession.setUserAgent(cleanUa);
      }
    } catch (uaErr) {
      console.warn('[PaneManager] Could not sanitize user agent:', uaErr);
    }

    const view = new WebContentsView({
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        session: providerSession,
        webSecurity: true,
        allowRunningInsecureContent: false
      }
    });

    const status: PaneStatus = {
      providerId,
      loading: true,
      canGoBack: false,
      canGoForward: false,
      currentUrl: config.url
    };

    const instance: PaneInstance = {
      providerId,
      view,
      isAttached: false,
      status
    };

    // Attach security and navigation handlers
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) {
        shell.openExternal(url);
        this.emitActivity('external_opened', `Opened link in default browser: ${url}`);
      }
      return { action: 'deny' };
    });

    view.webContents.on('will-navigate', (event, targetUrl) => {
      if (!isUrlAllowedForProvider(targetUrl, config)) {
        event.preventDefault();
        if (isSafeExternalUrl(targetUrl)) {
          shell.openExternal(targetUrl);
          this.emitActivity('external_opened', `Redirected external navigation to default browser: ${targetUrl}`);
        }
      }
    });

    view.webContents.on('did-start-loading', () => {
      instance.status.loading = true;
      instance.status.error = undefined;
      this.emitStatus({ ...instance.status });
    });

    view.webContents.on('did-stop-loading', () => {
      const nav = view.webContents.navigationHistory;
      instance.status.loading = false;
      instance.status.canGoBack = nav ? nav.canGoBack() : (view.webContents as any).canGoBack?.();
      instance.status.canGoForward = nav ? nav.canGoForward() : (view.webContents as any).canGoForward?.();
      instance.status.currentUrl = view.webContents.getURL();
      instance.status.title = view.webContents.getTitle();
      this.emitStatus({ ...instance.status });
      this.emitActivity('pane_navigated', `${config.name} loaded: ${instance.status.currentUrl}`);
    });

    view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
      // Ignore abort errors (-3, -2) triggered by normal redirects or quit
      if (errorCode === -3 || errorCode === -2) return;

      instance.status.loading = false;
      instance.status.error = `${errorDescription} (${errorCode})`;
      this.emitStatus({ ...instance.status });
      this.emitActivity('pane_nav_failed', `${config.name} failed to load: ${errorDescription}`, {
        errorCode,
        validatedURL
      });
    });

    // Start loading initial URL
    view.webContents.loadURL(config.url).catch((err: any) => {
      if (err?.code !== 'ERR_ABORTED' && err?.errno !== -3 && err?.errno !== -2) {
        console.error(`[PaneManager] Failed initial load for ${providerId}:`, err);
      }
    });

    this.panes.set(providerId, instance);
    this.emitActivity('pane_opened', `Initialized browser view for ${config.name}`);
    return instance;
  }

  public updateLayout(boundsMap: Record<ProviderId, PaneBounds>): void {
    if (this.mainWindow.isDestroyed()) return;

    const activeProviderIds = Object.keys(boundsMap) as ProviderId[];

    // 1. Position and attach active views
    for (const providerId of activeProviderIds) {
      const bounds = boundsMap[providerId];
      if (!bounds || bounds.width <= 0 || bounds.height <= 0) continue;

      let instance = this.panes.get(providerId);
      if (!instance) {
        instance = this.createPaneInstance(providerId);
      }

      // Check if attached
      if (!instance.isAttached) {
        this.mainWindow.contentView.addChildView(instance.view);
        instance.isAttached = true;
      }

      // Set coordinate bounds
      try {
        instance.view.setBounds({
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height)
        });
      } catch (boundsErr) {
        console.warn(`[PaneManager] Failed to set bounds for ${providerId}:`, boundsErr);
      }
    }

    // 2. Detach inactive views from the native contentView to avoid overlapping or ghost rendering
    for (const [providerId, instance] of this.panes.entries()) {
      const bounds = boundsMap[providerId];
      const shouldBeVisible = bounds && bounds.width > 0 && bounds.height > 0;

      if (!shouldBeVisible && instance.isAttached) {
        try {
          this.mainWindow.contentView.removeChildView(instance.view);
          instance.isAttached = false;
        } catch (removeErr) {
          console.warn(`[PaneManager] Failed to detach view for ${providerId}:`, removeErr);
        }
      }
    }
  }

  public reloadPane(providerId: ProviderId): void {
    const instance = this.panes.get(providerId);
    if (instance) {
      instance.status.loading = true;
      instance.status.error = undefined;
      this.emitStatus({ ...instance.status });
      instance.view.webContents.reload();
      this.emitActivity('pane_navigated', `Reloaded ${PROVIDERS[providerId].name}`);
    }
  }

  public goBackPane(providerId: ProviderId): void {
    const instance = this.panes.get(providerId);
    if (!instance) return;
    const nav = instance.view.webContents.navigationHistory;
    if (nav?.canGoBack()) {
      nav.goBack();
    } else if ((instance.view.webContents as any).canGoBack?.()) {
      (instance.view.webContents as any).goBack();
    }
  }

  public goForwardPane(providerId: ProviderId): void {
    const instance = this.panes.get(providerId);
    if (!instance) return;
    const nav = instance.view.webContents.navigationHistory;
    if (nav?.canGoForward()) {
      nav.goForward();
    } else if ((instance.view.webContents as any).canGoForward?.()) {
      (instance.view.webContents as any).goForward();
    }
  }

  public async clearPaneSession(providerId: ProviderId): Promise<boolean> {
    const config = PROVIDERS[providerId];
    if (!config) return false;

    try {
      const ses = session.fromPartition(config.partition);
      await ses.clearStorageData();
      await ses.clearCache();
      await ses.clearAuthCache();

      const instance = this.panes.get(providerId);
      if (instance) {
        instance.view.webContents.loadURL(config.url);
      }

      this.emitActivity('session_cleared', `Cleared isolated session data for ${config.name}`);
      return true;
    } catch (err) {
      console.error(`[PaneManager] Failed to clear session for ${providerId}:`, err);
      return false;
    }
  }

  public cleanup(): void {
    for (const [providerId, instance] of this.panes.entries()) {
      try {
        if (instance.isAttached && !this.mainWindow.isDestroyed()) {
          this.mainWindow.contentView.removeChildView(instance.view);
        }
        // Destroy webContents
        (instance.view.webContents as any).close?.();
      } catch (err) {
        console.warn(`[PaneManager] Error during cleanup for ${providerId}:`, err);
      }
    }
    this.panes.clear();
  }
}
