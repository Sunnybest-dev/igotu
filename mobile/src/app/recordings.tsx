import { useAudioPlayer } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { PinPad } from '../components/PinPad';
import { Body, Button, Card, Heading, Message, Screen } from '../components/ui';
import { api, errorMessage, Recording } from '../lib/api';
import { checkPin } from '../lib/pin';

const length = (s: number | null) => (s === null ? '' : ` · ${Math.floor(s / 60)} min ${s % 60} s`);

/** The user's recordings: listen, or delete with the PIN. Kept 30 days, then deleted by the server. */
export default function Recordings() {
  const [list, setList] = useState<Recording[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Recording | null>(null);
  const player = useAudioPlayer(null);
  const [queue, setQueue] = useState<{ id: string; urls: string[]; at: number } | null>(null);

  const load = useCallback(async () => {
    try { setList(await api.recordings()); setError(null); } catch (err) { setError(errorMessage(err)); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // Pieces play one after another.
  useEffect(() => {
    if (!queue) return;
    player.replace(queue.urls[queue.at]);
    player.play();
  }, [queue, player]);
  useEffect(() => {
    const sub = player.addListener('playbackStatusUpdate', s => {
      if (s.didJustFinish) setQueue(q => (q && q.at + 1 < q.urls.length ? { ...q, at: q.at + 1 } : null));
    });
    return () => sub.remove();
  }, [player]);

  const play = async (r: Recording) => {
    if (queue?.id === r.recordingId) { player.pause(); setQueue(null); return; }
    try {
      const { chunks } = await api.recording(r.recordingId);
      if (chunks.length) setQueue({ id: r.recordingId, urls: chunks.map(c => c.url), at: 0 });
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const onPin = useCallback(async (pin: string) => {
    if (!deleting) return;
    const result = await checkPin(pin);
    if (!result.ok) return setError(result.waitSeconds > 0 ? `Too many tries. Wait ${result.waitSeconds} seconds.` : 'Wrong PIN.');
    try {
      await api.deleteRecording(deleting.recordingId);
      setDeleting(null);
      setError(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [deleting, load]);

  if (deleting) {
    return (
      <Screen header>
        <Heading>Delete this recording?</Heading>
        <Body>It cannot be brought back, also not as evidence. Enter your safety PIN to delete it.</Body>
        <Message>{error}</Message>
        <PinPad onComplete={onPin} />
        <Button kind="link" title="Keep it" onPress={() => { setError(null); setDeleting(null); }} />
      </Screen>
    );
  }
  return (
    <Screen header onRefresh={load}>
      <Message>{error}</Message>
      {list?.length === 0 && <Body>You have no recordings.</Body>}
      {list?.map(r => (
        <Card key={r.recordingId}>
          <Heading>{new Date(r.createdAt).toLocaleString()}</Heading>
          <Body muted>
            {`${r.pieces ?? 0} pieces${length(r.durationSeconds)}`}
            {r.uploadStatus === 'COMPLETE' ? '' : ' · still uploading'}
            {` · kept until ${new Date(r.retentionExpiry).toLocaleDateString()}`}
          </Body>
          <Button kind="secondary" title={queue?.id === r.recordingId ? 'Stop playing' : 'Play'} onPress={() => { void play(r); }}
            disabled={!r.pieces} />
          <Button kind="danger" title="Delete" onPress={() => setDeleting(r)} />
        </Card>
      ))}
    </Screen>
  );
}
