/**
 * Dispatches OTP or alert messages through configured providers (Meta WhatsApp, Fast2SMS, Twilio)
 * or cleanly records them in-app when external provider credentials are not configured.
 */
export async function dispatchMessage(config, { phone, text, channel = 'whatsapp', provider }) {
  const chosen = String(provider || config.provider || 'inapp').toLowerCase();
  const normalizedChannel = channel === 'sms' ? 'sms' : 'whatsapp';
  const to = String(phone || '').startsWith('+') ? String(phone) : `+91${String(phone || '').replace(/\D/g, '').slice(-10)}`;

  if (chosen === 'meta' && normalizedChannel === 'whatsapp' && config.metaWaToken && config.metaWaPhoneId) {
    const res = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(config.metaWaPhoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.metaWaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: to.replace(/^\+/, ''),
        type: 'text',
        text: { body: text },
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Meta WhatsApp API error (${res.status}): ${errBody.slice(0, 160)}`);
    }
    return { ok: true, mode: 'live', status: 'sent', provider: 'meta' };
  }

  if (chosen === 'fast2sms' && normalizedChannel === 'sms' && config.fast2smsApiKey) {
    const num10 = to.replace(/\D/g, '').slice(-10);
    const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: config.fast2smsApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'q',
        message: text,
        language: 'english',
        flash: 0,
        numbers: num10,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(`Fast2SMS API error (${res.status}): ${errBody.slice(0, 160)}`);
    }
    return { ok: true, mode: 'live', status: 'sent', provider: 'fast2sms' };
  }

  if (chosen === 'twilio' && config.twilioAccountSid && config.twilioAuthToken) {
    const fromNum = normalizedChannel === 'whatsapp' ? config.twilioWaFrom : config.twilioFrom;
    const toNum = normalizedChannel === 'whatsapp' ? `whatsapp:${to}` : to;
    if (fromNum) {
      const params = new URLSearchParams({ From: fromNum, To: toNum, Body: text });
      const auth = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        }
      );
      if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Twilio API error (${res.status}): ${errBody.slice(0, 160)}`);
      }
      return { ok: true, mode: 'live', status: 'sent', provider: 'twilio' };
    }
  }

  // Local / in-app mode: no external gateway configured; succeed cleanly without failing.
  return { ok: true, mode: 'inapp', status: 'link-ready', provider: 'inapp' };
}
