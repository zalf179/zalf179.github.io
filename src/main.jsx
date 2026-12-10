import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { Button, Glass } from 'glisse';
import 'glisse/styles.css';
import '../css/style.css';
import { mountPortfolio } from '../js/main.js';

const lensStyle = {
  '--lg-glass-depth': 0.55,
  '--lg-glass-bend': 1.7,
  '--lg-glass-dispersion': 1.4,
  '--lg-glass-zoom': 1.29,
  '--lg-blur': '0px',
  '--lg-filter': 'saturate(1)',
  '--lg-glass': 'rgb(255 255 255 / 0.18)',
  '--lg-rim-shine': 0.8,
};

const helpLensStyle = {
  ...lensStyle,
  '--lg-glass-depth': 0.28,
  '--lg-glass-bend': 1.45,
  '--lg-glass-dispersion': 0.55,
  '--lg-glass-zoom': 1.08,
  '--lg-blur': '2px',
  '--lg-filter': 'saturate(1.1)',
  '--lg-glass': 'rgb(255 255 255 / 0.5)',
  '--lg-rim-shine': 0.65,
};

function LoadingCard() {
  const bootLines = [
    '[    0.000000] Rizal Portfolio boot sequence started',
    '[  OK  ] Initialized browser runtime',
    '[  OK  ] Mounted portfolio interface',
    '[  OK  ] Starting Three.js renderer',
    '[  OK  ] Preparing daylight environment',
    '[  WAIT ] Loading computer desk model',
    '[  WAIT ] Loading plants and desk props',
    '[  WAIT ] Loading field, grass, and flowers',
    '[  WAIT ] Loading equirectangular sky',
    '[  OK  ] Preparing instanced field meshes',
    '[  OK  ] Starting wind animation system',
    '[  OK  ] Configuring sunlight and soft shadows',
    '[  OK  ] Preparing Windows XP desktop',
    '[  OK  ] Connecting CSS3D monitor display',
    '[  OK  ] Configuring orbit controls',
    '[  OK  ] Preparing optional walk mode',
    '[  OK  ] Starting scene interaction layer',
    '[  OK  ] Checking monitor occlusion',
    '[  OK  ] Preparing coffee steam simulation',
    '[  OK  ] Finalizing portfolio scene',
  ];
  return (
    <div className="loader-inner">
      <div className="loader-brand">Ubuntu Server 24.04 LTS</div>
      <div className="loader-caption">rizal-portfolio login:</div>
      <div className="loader-mobile-note">[ NOTE ] For the best experience, open this portfolio on a PC.</div>
      <div className="loader-boot-lines" aria-hidden="true">
        {bootLines.map((line) => <div key={line}>{line}</div>)}
      </div>
      <div className="loader-bar"><span id="loader-fill" /></div>
      <div className="loader-label" id="loader-label">LOADING 0%</div>
      <div className="loader-enter-prompt" id="loader-enter-prompt" hidden>PRESS ENTER TO CONTINUE</div>
      <button className="loader-touch-prompt" id="loader-touch-prompt" type="button" hidden onClick={() => document.getElementById('loader')?.classList.add('done')}>
        [ TAP TO CONTINUE ]
      </button>
      <button id="loader-retry" type="button" hidden onClick={() => location.reload()}>
        [ retry ]
      </button>
    </div>
  );
}

function WalkIcon() {
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none"
         stroke="currentColor" strokeWidth="2.2"
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="13.5" cy="3.8" r="2.1" fill="currentColor" stroke="none" />
      <path d="M12.5 8 L11 14" />
      <path d="M12.3 8.8 L9 10.5 L8 14" />
      <path d="M12.3 8.8 L14.8 11.8 L18 13" />
      <path d="M11 14 L14 17 L15 22" />
      <path d="M11 14 L9.5 18 L6.5 21.5" />
    </svg>
  );
}

function WalkHelp() {
  return (
    <Glass id="walk-help" className="walk-help-glass" aria-hidden="true" hidden style={helpLensStyle}>
      <div className="walk-help-full">
        <div><span className="walk-help-keys"><kbd>WASD</kbd> / <kbd>&#8593;&#8592;&#8595;&#8594;</kbd></span><span>jalan</span></div>
        <div><span className="walk-help-keys"><kbd>Shift</kbd></span><span>lebih cepat</span></div>
        <div><span className="walk-help-keys"><kbd>Mouse</kbd></span><span>lihat sekitar</span></div>
        <div><span className="walk-help-keys"><kbd>ESC</kbd></span><span>kembali ke mode awal</span></div>
      </div>
    </Glass>
  );
}

function App() {
  useEffect(() => {
    let cancelled = false;
    let portfolio = null;
    if (!window.__portfolioLoadStartedAt) window.__portfolioLoadStartedAt = performance.now();

    // Deferring setup by a microtask lets React StrictMode's development-only
    // setup/cleanup probe cancel before any WebGL context or render loop starts.
    queueMicrotask(() => {
      if (cancelled) return;
      portfolio = mountPortfolio({
        canvas: document.getElementById('scene-canvas'),
        css3dLayer: document.getElementById('css3d-layer'),
        loaderEl: document.getElementById('loader'),
        loaderFill: document.getElementById('loader-fill'),
        loaderLabel: document.getElementById('loader-label'),
        loaderPrompt: document.getElementById('loader-enter-prompt'),
        loaderTouchPrompt: document.getElementById('loader-touch-prompt'),
        errorEl: document.getElementById('scene-error'),
        hintEl: document.getElementById('hint'),
        backBtn: document.getElementById('back-btn'),
        walkBtn: document.getElementById('walk-btn'),
        walkCrosshair: document.getElementById('walk-crosshair'),
        walkHelp: document.getElementById('walk-help'),
      });
      portfolio.ready.then(() => window.clearTimeout(window.__portfolioLoadTimeout));
    });

    return () => {
      cancelled = true;
      portfolio?.dispose();
    };
  }, []);

  return (
    <>
      <Glass id="portfolio-brand" className="portfolio-brand-glass" style={lensStyle}>
        Rizal Portofolio
      </Glass>
      <Button
        id="walk-btn"
        className="walk-glass-button"
        variant="glass"
        style={lensStyle}
        icon={<WalkIcon />}
        aria-label="Mode jalan"
        title="Mode jalan"
        type="button"
      />
      <div id="walk-crosshair" aria-hidden="true" hidden>+</div>
      <WalkHelp />
      <Button id="back-btn" className="back-glass-button" variant="glass" style={lensStyle} type="button" hidden>
        &larr; BACK
      </Button>
    </>
  );
}

createRoot(document.getElementById('react-glass-root')).render(
  <StrictMode>
    <App />
    {createPortal(<LoadingCard />, document.getElementById('loader'))}
  </StrictMode>,
);
