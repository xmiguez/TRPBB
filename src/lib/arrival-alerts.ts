export function alertsSupported() {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Resolves true when the user allows notifications (asks once if undecided). */
export async function ensureAlertPermission() {
  if (!alertsSupported()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission()) === "granted";
}

/** Only fires while the app is open: there is no push server behind this. */
export async function showArrivalAlert(title: string, body: string) {
  if (!alertsSupported() || Notification.permission !== "granted") return;
  const options: NotificationOptions = { body, tag: title, icon: "/pwa-icon/192" };
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration) {
    await registration.showNotification(title, options);
    return;
  }
  new Notification(title, options);
}
