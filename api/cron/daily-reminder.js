export default async function handler(req, res) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userId = process.env.APP_OWNER_USER_ID;

  if (!supabaseUrl || !serviceKey || !userId) {
    return res.status(200).json({
      ok: true,
      mode: 'local',
      message: 'Local PWA handles scheduled reminders directly in browser.',
    });
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  const pendingRes = await fetch(
    `${supabaseUrl}/rest/v1/notification_records?user_id=eq.${encodeURIComponent(userId)}&status=eq.pending&select=id`,
    { headers }
  );
  const pendingRows = pendingRes.ok ? await pendingRes.json() : [];

  return res.status(200).json({
    ok: true,
    pendingCount: pendingRows.length,
    evaluatedAt: new Date().toISOString(),
  });
}
