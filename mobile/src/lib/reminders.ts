import * as Notifications from 'expo-notifications';
import './push'; // shows notifications while the app is open

/*
 * Reminders for the safety timer, made by the phone itself, so they also work offline.
 * The server does not depend on them: it alerts the contacts whatever the phone does.
 */
export const WARN_BEFORE_MS = 10 * 60_000;

export const reminders = {
  async allowed() {
    const current = await Notifications.getPermissionsAsync();
    return current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
  },

  /** Replaces any earlier reminders. Times already past are left out. */
  async schedule(dueAt: Date) {
    await reminders.clear();
    const at = [
      { date: new Date(dueAt.getTime() - WARN_BEFORE_MS), body: 'Your safety timer ends in 10 minutes. Check in or add time.' },
      { date: dueAt, body: 'Check in now. If you do not, your contacts are alerted in 5 minutes.' },
    ];
    for (const { date, body } of at.filter(r => r.date.getTime() > Date.now())) {
      await Notifications.scheduleNotificationAsync({
        content: { title: 'IGOT-U', body, data: { timer: true } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
      });
    }
  },

  /** Only the timer's own reminders. */
  async clear() {
    for (const n of await Notifications.getAllScheduledNotificationsAsync())
      if (n.content.data?.timer) await Notifications.cancelScheduledNotificationAsync(n.identifier);
  },
};
