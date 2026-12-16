// Runs once when the Next.js server starts (see node_modules/next/dist/docs/01-app/02-guides/instrumentation.md).
// Used by the E-commerce label reader: pick up uploads that were still being read when the server stopped,
// and expire / delete old uploaded PDFs on a timer.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis;

  // Delete old notifications and API logs (days are set on the Data Retention page): once shortly after start, then every 6 hours.
  if (!g.__retentionTimerStarted) {
    g.__retentionTimerStarted = true;
    setTimeout(async () => {
      try {
        const { runRetentionCleanup } = await import("./lib/dataRetention");
        const tick = () => runRetentionCleanup()
          .then((r) => (r.notifications || r.apiLogs) && console.log("[retention] deleted", r))
          .catch((e) => console.error("[retention] cleanup failed", e.message));
        tick();
        setInterval(tick, 6 * 60 * 60 * 1000).unref();
      } catch (e) {
        console.error("[retention] background start failed", e.message);
      }
    }, 60 * 1000);
  }

  // Low stock alerts: every 30 minutes, tell the people who can edit inventory (and the mail addresses set on the Low Stock Alerts page)
  // about watched items that have fallen to their level.
  if (!g.__lowStockTimerStarted) {
    g.__lowStockTimerStarted = true;
    setTimeout(async () => {
      try {
        const { runLowStockCheck } = await import("./lib/lowStock");
        const tick = () => runLowStockCheck().then((r) => r.alerted && console.log("[lowStock] alerted", r)).catch((e) => console.error("[lowStock] check failed", e.message));
        tick();
        setInterval(tick, 30 * 60 * 1000).unref();
      } catch (e) {
        console.error("[lowStock] start failed", e.message);
      }
    }, 240 * 1000);
  }

  // Backup reminder: tells the Admins (once a day) when the last database backup is older than the chosen days, or never taken.
  if (!g.__backupReminderStarted) {
    g.__backupReminderStarted = true;
    setTimeout(async () => {
      try {
        const { sendBackupReminder } = await import("./lib/backupReminder");
        const tick = () => sendBackupReminder().catch((e) => console.error("[backup] reminder failed", e.message));
        tick();
        setInterval(tick, 6 * 60 * 60 * 1000).unref();
      } catch (e) {
        console.error("[backup] reminder start failed", e.message);
      }
    }, 200 * 1000);
  }

  // Shopify auto fetch: every minute, bring in new orders and apply the changes made on Shopify (no button to press).
  if (!g.__shopifyPollTimerStarted) {
    g.__shopifyPollTimerStarted = true;
    (async () => {
      try {
        const { runShopifyPoll } = await import("./lib/shopifyPoll");
        let running = false;
        const tick = () => {
          if (running) return Promise.resolve();
          running = true;
          return runShopifyPoll().then((r) => (r.created || r.updated) && console.log("[shopify] auto fetch", r)).catch((e) => console.error("[shopify] auto fetch failed", e.message)).finally(() => { running = false; });
        };
        setTimeout(tick, 20 * 1000).unref();
        setInterval(tick, 60 * 1000).unref(); // every minute: a new Shopify order is in IMS within 1-2 minutes
      } catch (e) { console.error("[shopify] auto fetch start failed", e.message); }
    })();
  }

  // Shopify module: every 30 minutes, ask Delhivery where the parcels of dispatched Shopify orders are (Delivered closes the order).
  if (!g.__shopifyShipmentTimerStarted) {
    g.__shopifyShipmentTimerStarted = true;
    (async () => {
      try {
        const { refreshShipments } = await import("./lib/shopifyModule");
        const tick = () => refreshShipments().then((r) => r.updated && console.log("[shopify] shipments updated", r)).catch((e) => console.error("[shopify] shipment refresh failed", e.message));
        setTimeout(tick, 90 * 1000).unref();
        setInterval(tick, 30 * 60 * 1000).unref();
      } catch (e) { console.error("[shopify] shipment timer start failed", e.message); }
    })();
  }

  // Shopify: every 2 minutes, send the tracking number of dispatched Shopify orders back to Shopify.
  if (!g.__shopifyFulfilTimerStarted) {
    g.__shopifyFulfilTimerStarted = true;
    setTimeout(async () => {
      try {
        const { runShopifyFulfilmentRound } = await import("./lib/shopifyFulfil");
        const tick = () => runShopifyFulfilmentRound().then((r) => r.sent && console.log("[shopify] tracking sent", r)).catch((e) => console.error("[shopify] fulfilment round failed", e.message));
        tick();
        setInterval(tick, 2 * 60 * 1000).unref();
      } catch (e) {
        console.error("[shopify] fulfilment start failed", e.message);
      }
    }, 90 * 1000);
  }

  // Contract workflow: every 2 minutes (a) the stage timers (reminders, late alerts, move to backup) and (b) the Billing and
  // Dispatch tasks of confirmed orders, so alerts and emails go out even when nobody has the web app open.
  if (!g.__workflowTimerStarted) {
    g.__workflowTimerStarted = true;
    setTimeout(async () => {
      try {
        const { runOrderStageRound } = await import("./lib/orderStageTasks");
        const { runWorkflowTimers } = await import("./lib/contractWorkflow");
        const { mysqlPool } = await import("./lib/db");
        const tick = async () => {
          try {
            const [cos] = await mysqlPool.query("SELECT DISTINCT companyGuid FROM workflow_stage_config");
            for (const c of cos) await runWorkflowTimers(c.companyGuid).catch((e) => console.error("[workflow] timers failed", e.message));
            await runOrderStageRound();
          } catch (e) {
            console.error("[workflow] background round failed", e.message);
          }
        };
        tick();
        setInterval(tick, 2 * 60 * 1000).unref();
      } catch (e) {
        console.error("[workflow] background start failed", e.message);
      }
    }, 45 * 1000);
  }

  // POD Pending: orders that show Delivered but have no Delivery Proof get a task + notification (once each), by any path.
  if (!g.__podSweepStarted) {
    g.__podSweepStarted = true;
    setTimeout(async () => {
      try {
        const { sweepPodPending } = await import("./lib/podFollowUp");
        const { mysqlPool } = await import("./lib/db");
        const tick = async () => {
          try {
            const [cos] = await mysqlPool.query("SELECT guid FROM companies WHERE isActive = 1");
            for (const c of cos) await sweepPodPending(c.guid);
          } catch (e) { console.error("[pod-followup] round failed", e.message); }
        };
        tick();
        setInterval(tick, 3 * 60 * 60 * 1000).unref();
      } catch (e) {
        console.error("[pod-followup] start failed", e.message);
      }
    }, 300 * 1000);
  }

  // WhatsApp: reconnect on start only when a login is already saved (otherwise the Connect button on the WhatsApp page shows the QR).
  if (!g.__waAutostarted) {
    g.__waAutostarted = true;
    setTimeout(() => {
      import("./lib/whatsapp/service")
        .then((m) => m.autostartIfSaved())
        .catch((e) => console.error("[whatsapp] autostart failed", e.message));
    }, 10 * 1000);
    // Once connected, WhatsApp stays connected: every minute, bring it back if it dropped by itself (not after a manual Disconnect)
    setInterval(() => {
      import("./lib/whatsapp/service").then((m) => m.ensureConnected()).catch(() => {});
    }, 60 * 1000).unref();
  }

  // India Post: refresh tracking of in-transit India Post orders every few hours (Courier Settings > India Post > Tracking refresh,
  // default 3). Always started; each round does nothing until the login details are filled in.
  if (!g.__indiaPostTimerStarted) {
    g.__indiaPostTimerStarted = true;
    setTimeout(async () => {
      try {
        const { indiaPostReady, loadIndiaPostSettings } = await import("./lib/indiaPost");
        const { syncIndiaPost } = await import("./lib/indiaPostSync");
        const hours = Number((await loadIndiaPostSettings()).syncHours) || 3;
        const tick = async () => {
          try {
            if (!(await indiaPostReady())) return;
            const r = await syncIndiaPost();
            if (r.checked) console.log("[india-post] sync", r);
          } catch (e) {
            console.error("[india-post] sync failed", e.cause ? `${e.message}: ${e.cause.code || e.cause.message}` : e.message);
          }
        };
        tick();
        setInterval(tick, hours * 60 * 60 * 1000).unref();
      } catch (e) {
        console.error("[india-post] background start failed", e.message);
      }
    }, 90 * 1000);
  }

  // Delhivery: move the logistics status (In Transit / Delivered / RTO) of Delhivery orders forward by itself, every few hours
  // (env DELHIVERY_SYNC_HOURS, default 3). Does nothing until a Delhivery account is saved in Courier Settings.
  if (!g.__delhiverySyncStarted) {
    g.__delhiverySyncStarted = true;
    setTimeout(() => {
      const hours = Number(process.env.DELHIVERY_SYNC_HOURS) || 3;
      const tick = async () => {
        try {
          const { syncDelhivery } = await import("./lib/delhiverySync");
          const r = await syncDelhivery();
          if (r.checked) console.log("[delhivery-sync]", r);
        } catch (e) {
          console.error("[delhivery-sync] failed", e.cause ? `${e.message}: ${e.cause.code || e.cause.message}` : e.message);
        }
      };
      tick();
      setInterval(tick, hours * 60 * 60 * 1000).unref();
    }, 120 * 1000);
  }

  // Billing: once a day, a reminder for orders delivered more than 7 days ago whose payment is still not recorded.
  if (!g.__paymentReminderStarted) {
    g.__paymentReminderStarted = true;
    setTimeout(() => {
      const tick = async () => {
        try {
          const { sendPaymentPendingReminders } = await import("./lib/paymentReminders");
          const r = await sendPaymentPendingReminders();
          if (r.sent) console.log("[payment-reminder]", r);
        } catch (e) {
          console.error("[payment-reminder] failed", e.message);
        }
      };
      tick();
      setInterval(tick, 6 * 60 * 60 * 1000).unref(); // checked every 6 hours; it sends at most one reminder per company per day
    }, 150 * 1000);
  }

  // Stock Check pictures: every 20 minutes the AI finds pictures for a few models that have none (new models included),
  // within each company's daily limit (Stock Check Setup). Does nothing when switched off or no OpenAI key is set.
  if (!g.__aiImagesStarted) {
    g.__aiImagesStarted = true;
    setTimeout(async () => {
      try {
        const { runAutoPictures } = await import("./lib/aiImages");
        let busy = false;
        const tick = async () => {
          if (busy) return;
          busy = true;
          try { const r = await runAutoPictures(5); if (r.tried) console.log("[aiImages]", r); }
          catch (e) { console.error("[aiImages] run failed", e.message); }
          finally { busy = false; }
        };
        tick();
        setInterval(tick, 20 * 60 * 1000).unref();
      } catch (e) {
        console.error("[aiImages] start failed", e.message);
      }
    }, 300 * 1000);
  }

  if (g.__ecomBackgroundStarted) return;
  g.__ecomBackgroundStarted = true;

  // Never let a failure here (e.g. database not up yet) stop the server from starting.
  setTimeout(async () => {
    try {
      const { resumePending, runCleanup } = await import("./lib/ecom/service");
      const resumed = await resumePending();
      if (resumed) console.log(`[ecom] resuming ${resumed} unfinished upload(s)`);
      const tick = () => runCleanup()
        .then((r) => (r.expired || r.purged) && console.log("[ecom] cleanup", r))
        .catch((e) => console.error("[ecom] cleanup failed", e.message));
      tick();
      setInterval(tick, 10 * 60 * 1000).unref();
    } catch (e) {
      console.error("[ecom] background start failed", e.message);
    }
  }, 5000);
}
