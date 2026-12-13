import { File, Paths } from 'expo-file-system';
import { vault } from './vault';

/**
 * An iPhone keeps Keychain entries when an app is deleted. Without this, installing
 * the app again, perhaps by the phone's next owner, would open the old account.
 */
export async function clearLeftoversFromOldInstall() {
  const marker = new File(Paths.document, 'installed');
  if (marker.exists) return;
  await vault.clear();
  marker.create();
}
