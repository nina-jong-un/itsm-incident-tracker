// GET /api/incidents
// A Vercel serverless function. The browser calls this URL; this code calls
// ServiceNow with credentials from environment variables and returns plain JSON.
// If ServiceNow is not configured or not reachable, the page falls back to sample data.

const { readConfig, loadSnapshot, ServiceNowError } = require('./_servicenow');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const cfg = readConfig(process.env);
  if (!cfg) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({
      error: 'not_configured',
      message: 'Live data is not set up: SN_INSTANCE, SN_USER and SN_PASSWORD are not all set.',
    });
  }

  try {
    const snapshot = await loadSnapshot(cfg);
    // Vercel's CDN keeps this answer for 5 minutes, so many visitors cause one
    // ServiceNow call, not one each. This plays the role of the 10-minute sync job.
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(snapshot);
  } catch (e) {
    const known = e instanceof ServiceNowError;
    console.error('ServiceNow load failed:', e);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(known ? e.status : 500).json({
      error: known ? e.code : 'internal',
      message: known ? e.message : 'Unexpected error while reading ServiceNow.',
    });
  }
};
