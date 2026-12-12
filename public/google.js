import { send } from './cloud-ui.js';
const container = document.getElementById('google-btn');
function error(err) {
  container.textContent = '';
  document.getElementById('error').textContent = err.message + ' Refresh to try again.';
}
try {
  const challenge = await send('auth/challenge', {});
  const sdk = document.createElement('script');
  sdk.src = 'https://accounts.google.com/gsi/client';
  await new Promise((resolve, reject) => {
    sdk.onload = resolve;
    sdk.onerror = () => reject(new Error('Could not load Google sign-in.'));
    document.head.append(sdk);
  });
  google.accounts.id.initialize({
    client_id: challenge.clientId,
    nonce: challenge.nonce,
    auto_select: false,
    callback: async ({ credential }) => {
      try {
        container.textContent = 'Verifying your account…';
        const session = await send('auth/google', { credential });
        location.replace(session.role === 'admin' ? '/admin' : '/#cloud-panel');
      } catch (err) {
        error(err);
      }
    },
  });
  container.textContent = '';
  google.accounts.id.renderButton(container, {
    type: 'standard',
    size: 'large',
    theme: 'outline',
    text: 'continue_with',
  });
} catch (err) {
  error(err);
}
