import { ICONS } from './icons.js';
import { loadGeminiApiKey, saveGeminiApiKey } from './storage.js';
import { verifyGeminiApiKey } from './wordGenerator.js';

export function openGeminiKeyModal({ onUpdated } = {}) {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;

  const currentKey = loadGeminiApiKey();

  modalRoot.innerHTML = `
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Optional Gemini API Key"
      class="modal-backdrop"
      data-gemini-backdrop
    >
      <div class="modal-panel" data-gemini-panel>
        <div class="modal-header">
          <div>
            <h2 class="modal-title">AI Phrases (Optional)</h2>
            <p class="modal-subtitle">Uses official @google/genai CDN directly in your browser</p>
          </div>
          <button type="button" class="soft-btn" aria-label="Close modal" data-gemini-close>
            ${ICONS.x()}
          </button>
        </div>

        <p class="modal-note">
          By default, CipherDash.IO uses its built-in English dictionary generator offline with no API key.
          If you want AI-generated English phrases on GitHub Pages, paste your own Gemini API key below.
          It is stored only in this browser's localStorage and never uploaded anywhere else.
        </p>

        <form data-gemini-form>
          <label for="gemini-api-key-input" class="control-label">Personal Gemini API Key</label>
          <input
            id="gemini-api-key-input"
            type="password"
            autocomplete="off"
            spellcheck="false"
            placeholder="AIza..."
            value="${currentKey.replace(/"/g, '&quot;')}"
            class="text-input"
            style="width:100%;margin-top:0.375rem;"
          />
          <p data-gemini-feedback class="modal-note" style="margin-top:0.5rem;margin-bottom:0;min-height:1rem;"></p>

          <div class="modal-actions">
            ${
              currentKey
                ? '<button type="button" class="soft-btn" data-gemini-clear>Clear Key</button>'
                : ''
            }
            <button type="button" class="soft-btn" data-gemini-test>Test Key</button>
            <button type="submit" class="primary-btn">Save Key</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const backdrop = modalRoot.querySelector('[data-gemini-backdrop]');
  const panel = modalRoot.querySelector('[data-gemini-panel]');
  const input = modalRoot.querySelector('#gemini-api-key-input');
  const feedback = modalRoot.querySelector('[data-gemini-feedback]');
  const form = modalRoot.querySelector('[data-gemini-form]');

  const close = () => {
    window.removeEventListener('keydown', onEsc);
    modalRoot.innerHTML = '';
  };

  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onEsc);

  backdrop.addEventListener('click', close);
  panel.addEventListener('click', (e) => e.stopPropagation());
  modalRoot.querySelector('[data-gemini-close]').addEventListener('click', close);

  modalRoot.querySelector('[data-gemini-clear]')?.addEventListener('click', () => {
    saveGeminiApiKey('');
    onUpdated?.('');
    close();
  });

  modalRoot.querySelector('[data-gemini-test]').addEventListener('click', async () => {
    const candidate = input.value.trim();
    feedback.style.color = '#3B5978';
    feedback.textContent = 'Testing connection via esm.run/@google/genai…';
    try {
      await verifyGeminiApiKey(candidate);
      feedback.style.color = '#059669';
      feedback.textContent = 'Key verified! Click Save Key to enable AI phrases.';
    } catch (err) {
      feedback.style.color = '#DC2626';
      feedback.textContent = err instanceof Error ? err.message : 'Unable to verify Gemini API key.';
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const candidate = input.value.trim();
    saveGeminiApiKey(candidate);
    onUpdated?.(candidate);
    close();
  });

  input.focus();
}
