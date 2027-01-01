# Health Log and the hub's push service (R091-4)

Agreed, not connected yet. Health Log builds this only when the owner asks. It stays receive-only for everything else.

## 1. Register a phone
Done once per phone, **in Akatsuki**, signed in: reminder settings, turn on notifications. Health Log does not ask for notification permission, keep push keys or store devices.

## 2. Send a message
From the signed-in app:

```js
const { data: id, error } = await supabase.rpc('akatsuki_broadcast_create', {
  p_title: 'Health Log: something is waiting for you',   // always exactly this
  p_body: null,                                          // always empty
  p_due_at: new Date().toISOString(),                    // or a later time
  p_category: 'general', p_repeat_days: 0, p_timezone: 'Asia/Tokyo',
  p_app: 'healthlog',
  p_request_id: requestId,                               // a uuid you save first; a retry with the same one never duplicates
});
```

From a server job (no signed-in user), set the owner for that transaction, then make the same call:

```sql
perform set_config('request.jwt.claims', json_build_object('sub', v_user_id, 'role', 'authenticated')::text, true);
perform public.akatsuki_broadcast_create('Health Log: something is waiting for you', null, now(), 'general', 0, 'Asia/Tokyo', 'healthlog', v_request_id);
```

- Never put a symptom, medicine, item or date in the title, body or request id. The hub does not check the text, so Health Log must.
- Send at most one at a time: wait until the last one is answered (`akatsuki_broadcasts.state` for the returned id is no longer `scheduled`).
- It is a normal Akatsuki reminder. It also shows over every app until Done, and tapping the notification opens Akatsuki, not Health Log.
- `akatsuki_broadcast_cancel(p_id)` removes one that is no longer needed.

## 3. Registration
`sql/akatsuki_health_decisions_R091.sql` already sets it: Health Log emits `notify.generic`, and the route `healthlog → hub` is `proposed`. Report the first real message to the hub, which then marks the route live.
