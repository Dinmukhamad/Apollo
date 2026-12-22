import { useCallback, useState, type FormEvent } from 'react';
import { api, call } from '../api/client';
import { when } from '../lesson/labels';
import { Button, Field, Loading, Status, useLoad, useTitle } from '../ui/kit';

const STATUS = { active: 'Действует', used: 'Принято', revoked: 'Отозвано', expired: 'Срок вышел' } as const;

export default function InvitesPage() {
  const { data, error, reload } = useLoad(useCallback(() => call(api.GET('/api/v1/admin/invites')), []));
  const [made, setMade] = useState<{ link: string; until: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState('');
  useTitle('Приглашения');

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy('new');
    setFailure('');
    const r = await call(api.POST('/api/v1/admin/invites', { body: { note: String(new FormData(form).get('note')) } }));
    setBusy(null);
    if (!r.data) return setFailure(r.error);
    setMade({ link: location.origin + r.data.path, until: r.data.expires_at });
    setCopied(false);
    form.reset();
    reload();
  }
  async function revoke(id: number) {
    setBusy(String(id));
    setFailure('');
    const r = await call(api.DELETE('/api/v1/admin/invites/{invite_id}', { params: { path: { invite_id: id } } }));
    setBusy(null);
    if (!r.data) setFailure(r.error);
    reload();
  }
  async function copy() {
    try { await navigator.clipboard.writeText(made!.link); setCopied(true); } catch { setFailure('Скопировать не получилось. Выдели ссылку и скопируй сам.'); }
  }
  return (
    <div className="page">
      <div className="stack"><h1>Приглашения</h1><p className="lead">По ссылке человек получает роль преподавателя: он создаёт свои курсы, а чужие не видит. Ссылка срабатывает один раз и действует 7 дней.</p></div>
      <section className="panel"><h2>Пригласить преподавателя</h2>
        <form noValidate onSubmit={create}>
          <Field label="Для кого" name="note" maxLength={200} autoComplete="off" hint="Заметка для тебя, человек её не увидит. Можно не заполнять." />
          <Button type="submit" kind="primary" busy={busy === 'new'}>Создать ссылку</Button>
        </form>
        <Status tone="bad">{failure}</Status>
        <div role="status">
          {made && (
            <div className="invite-link"><p><b>Отправь эту ссылку сам.</b> Она видна только сейчас и действует до {when(made.until)}.</p>
              <output>{made.link}</output>
              <Button onClick={copy}>{copied ? 'Скопировано' : 'Скопировать ссылку'}</Button></div>
          )}
        </div>
      </section>
      {!data ? <Loading error={error} retry={reload} /> : data.invites.length > 0 && (
        <section className="stack"><h2>Все приглашения</h2>
          <ul className="invites">
            {data.invites.map((i) => (
              <li key={i.id}>
                <div><b>{i.note || 'Без заметки'}</b><small>{STATUS[i.status]}{i.used_by ? `: ${i.used_by}, ${when(i.used_at!)}` : i.status === 'active' ? ` до ${when(i.expires_at)}` : ''}</small></div>
                {i.status === 'active' && <Button className="btn-small" busy={busy === String(i.id)} onClick={() => revoke(i.id)}>Отозвать<span className="sr-only"> приглашение: {i.note || 'без заметки'}</span></Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
