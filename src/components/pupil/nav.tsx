import { usePathname, useRouter, type Href } from 'expo-router';
import { NavButton, NavPill } from '@/components/nav-bar';
import { usePupilSession } from '@/hooks/pupil-session';
import { emitTabReset } from '@/hooks/tab-reset';

const PUPIL_NAV = [
  { href: '/', label: 'My lessons' },
  { href: '/theory', label: 'Theory' },
  { href: '/help', label: 'Help' },
] as const;

/** The pupil site's bottom pill, in the same style as the instructor app's. */
export function PupilNavBar() {
  const router = useRouter();
  const pathname = usePathname();
  const { state } = usePupilSession();
  if (state.status !== 'ready' || pathname === '/privacy') return null;

  return (
    <NavPill>
      {PUPIL_NAV.map((item) => {
        const active = pathname === item.href;
        return (
          <NavButton
            key={item.href}
            label={item.label}
            active={active}
            onPress={() => {
              router.navigate(item.href as Href);
              if (active) emitTabReset(item.href);
            }}
          />
        );
      })}
    </NavPill>
  );
}
