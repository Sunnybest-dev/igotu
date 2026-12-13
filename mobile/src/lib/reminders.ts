import * as Notifications from 'expo-notifications';

/*
 * Reminders for the safety timer, made by the phone itself, so they also work offline.
 * The server does not depend on them: it alerts the contacts whatever the phone does.
 */
export const WARN_BEFORE_MS = 10 * 60_000;

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export const reminders = {
  async allowed() {
    const current = await Notifications.getPermissionsAsync();
    return current.granted || (current.canAskAgain && (await Notifications.requestPermissionsAsync()).granted);
  },

  /** Replaces any earlier reminders. Times already past are left out. */
  async schedule(dueAt: Date) {
    await Notifications.cancelAllScheduledNotificationsAsync();
    const at = [
      { date: new Date(dueAt.getTime() - WARN_BEFORE_MS), body: 'Your safety timer ends in 10 minutes. Check in or add time.' },
      { date: dueAt, body: 'Check in now. If you do not, your contacts are alerted in 5 minutes.' },
    ];
    for (const { date, body } of at.filter(r => r.date.getTime() > Date.now())) {
      await Notifications.scheduleNotificationAsync({
        content: { title: 'IGOT-U', body },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
      });
    }
  },

  clear: () => Notifications.cancelAllScheduledNotificationsAsync(),
};
