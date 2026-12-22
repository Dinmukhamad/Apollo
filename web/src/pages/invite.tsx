import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, call } from '../api/client';
import { useSession } from '../session';
import { Button, Status, useSlow } from '../ui/kit';
import { AuthLayout } from './auth';

export function InvitePage() {
  const { code = '' } = useParams();
  const { state, setUser } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const slow = useSlow(busy);

  if (state.status !== 'user') {
    return (
      <AuthLayout title="Тебя приглашают преподавать" lead="Преподаватель создаёт курсы в Apollo и видит, как их проходят ученики.">
        <p className="stack">
          <Link className="btn btn-primary" to={`/register?invite=${encodeURIComponent(code)}`}>Создать аккаунт</Link>
          <Link className="btn btn-secondary" to={`/login?next=${encodeURIComponent(`/invite/${encodeURIComponent(code)}`)}`}>У меня есть аккаунт</Link>
        </p>
      </AuthLayout>
    );
  }
  if (state.user.role !== 'student') {
    return (
      <AuthLayout title="Приглашение не нужно" lead="Твой аккаунт уже может создавать курсы. Ссылку можно передать другому человеку.">
        <Link className="btn btn-primary" to="/">На главную</Link>
      </AuthLayout>
    );
  }
  async function accept() {
    setBusy(true);
    setFailure('');
    const r = await call(api.POST('/api/v1/invites/accept', { body: { code } }));
    setBusy(false);
    if (!r.data) return setFailure(r.error);
    await navigate('/profile', { replace: true });
    setUser(r.data);
  }
  return (
    <AuthLayout title="Тебя приглашают преподавать" lead={<>Аккаунт <b>{state.user.login}</b> получит роль преподавателя. Учиться на курсах можно будет как раньше.</>}>
      <Status tone="bad">{failure}</Status>
      <Button kind="primary" busy={busy} onClick={accept}>Принять приглашение</Button>
      <Status tone="info">{slow}</Status>
    </AuthLayout>
  );
}
