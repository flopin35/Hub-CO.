import { Navigate } from 'react-router-dom';
import { useSession } from '../state/session';
import { Boot } from '../components/Boot';

export const LAST_COMPANY = 'hubco-last-company';

export default function AppHome() {
  const { profile } = useSession();
  if (!profile) return <Boot />;
  const ids = profile.companyIds ?? [];
  if (!ids.length) return <Navigate to="/app/new" replace />;
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_COMPANY);
  } catch {
    /* ignore */
  }
  return <Navigate to={`/app/${last && ids.includes(last) ? last : ids[0]}`} replace />;
}
