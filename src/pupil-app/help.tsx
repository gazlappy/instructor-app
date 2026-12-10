import HelpScreen from '@/app/(tabs)/help';
import { PupilGate } from '@/components/pupil/gate';
import { usePupilSession } from '@/hooks/pupil-session';

export default function PupilHelp() {
  const { state } = usePupilSession();
  return state.status === 'ready' ? <HelpScreen /> : <PupilGate />;
}
