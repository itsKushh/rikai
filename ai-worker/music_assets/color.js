const colorLabels = {
  progressColor: 'Couleur de la progression',
  queueColor: 'Couleur du fond', historyColor: 'Couleur du fond',
  queueText: 'Couleur du texte', historyText: 'Couleur du texte', minimalText: 'Couleur du texte', color: 'Teinte personnalisée' };
const colorPresets = [
  ['Blanc', '#ffffff'], ['Gris clair', '#b6b6bf'], ['Noir', '#171719'],
  ['Lavande', '#bbadff'], ['Menthe', '#93dfbf'], ['Ambre', '#f4c38b']
];

function colorField(key) {
  return '<rikai-color data-key="' + key + '"></rikai-color>';
}

function parseHex(value, allowShort = false) {
  const digits = value.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(digits)) return '#' + digits.toLowerCase();
  if (allowShort && /^[0-9a-f]{3}$/i.test(digits))
    return '#' + [...digits.toLowerCase()].map(digit => digit + digit).join('');
  return null;
}

function readHSV(hex, previousHue) {
  const [r, g, b] = hex.slice(1).match(/../g).map(pair => parseInt(pair, 16) / 255);
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  let hue = previousHue;
  if (delta) {
    const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
    hue = (sector * 60 + 360) % 360;
  }
  return { hue, sat: max ? delta / max : 0, val: max };
}

function hexFromHSV({hue, sat, val}) {
  const channel = n => {
    const k = (n + hue / 60) % 6;
    const c = val - val * sat * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

class RikaiColor extends HTMLElement {
  connectedCallback() {
    this.key = this.dataset.key;
    const label = tr(colorLabels[this.key]);
    if (!label || this.firstElementChild) return;
    const id = 'palette-' + this.key;
    this.innerHTML = '<div class="field"><span id="'+id+'-label">'+label+'</span>'+
      '<button class="choice rk-color-trigger" type="button" aria-haspopup="dialog" aria-expanded="false" aria-labelledby="'+id+'-label '+id+'-value" popovertarget="'+id+'">'+
      '<i class="rk-swatch" aria-hidden="true"></i><span id="'+id+'-value" class="rk-hex-value"></span>'+icon('chevron-down')+'</button></div>'+
      '<div class="rk-color-panel" id="'+id+'" popover="auto" role="dialog" aria-labelledby="'+id+'-label">'+
      '<div class="rk-color-heading"><strong>'+label+'</strong><button type="button" class="quiet square rk-close" aria-label="'+esc(tr("Fermer le sélecteur"))+'">'+icon('xmark')+'</button></div>'+
      '<div class="rk-spectrum" role="group" aria-label="'+esc(tr("Saturation et luminosité"))+'"><i aria-hidden="true"></i>'+
      '<input class="rk-sr" type="range" min="0" max="100" data-component="sat" aria-label="'+esc(tr("Saturation en pourcentage"))+'">'+
      '<input class="rk-sr" type="range" min="0" max="100" data-component="val" aria-label="'+esc(tr("Luminosité en pourcentage"))+'"></div>'+
      '<input class="rk-hue" type="range" min="0" max="360" data-component="hue" aria-label="'+esc(tr("Teinte en degrés"))+'">'+
      '<label class="rk-hex-row"><span>Hex</span><input type="text" class="rk-hex" maxlength="7" aria-label="'+esc(tr("Code hexadécimal"))+'" aria-describedby="'+id+'-error" spellcheck="false" autocapitalize="characters" autocomplete="off"></label>'+
      '<small id="'+id+'-error" class="rk-color-error" role="status" hidden>'+esc(tr('Utilisez 3 ou 6 chiffres de 0 à 9 ou de A à F.'))+'</small>'+
      '<div class="rk-presets" role="group" aria-label="'+esc(tr("Couleurs prédéfinies"))+'">'+colorPresets.map(([name,color])=>
        '<button type="button" data-preset="'+color+'" style="--preset:'+color+'" aria-label="'+esc(tr(name))+'" title="'+esc(tr(name))+'" aria-pressed="false"></button>').join('')+'</div></div>';
    this.trigger = this.querySelector('.rk-color-trigger');
    this.panel = this.querySelector('.rk-color-panel');
    this.spectrum = this.querySelector('.rk-spectrum');
    this.hex = this.querySelector('.rk-hex');
    this.current = parseHex(cfg[this.key]) || (this.key === "minimalText" ? "#f4f4f5" : "#73648c");
    this.hsv = readHSV(this.current, 0);
    this.draw();
    this.positionPanel = this.positionPanel.bind(this);
    this.panel.addEventListener('beforetoggle', e => {
      const open = e.newState === 'open';
      this.trigger.setAttribute('aria-expanded', String(open));
      if (open) {
        this.setError(false);
        this.draw();
        window.addEventListener('resize', this.positionPanel);
        window.addEventListener('scroll', this.positionPanel, true);
        requestAnimationFrame(this.positionPanel);
      } else {
        this.stopPositioning();
      }
    });
    this.querySelector('.rk-close').addEventListener('click', () => this.close());
    this.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.panel.matches(':popover-open')) {
        e.preventDefault(); e.stopPropagation(); this.close();
      }
    });
    this.addEventListener('focusout', e => {
      if (e.relatedTarget && !this.contains(e.relatedTarget) && this.panel.matches(':popover-open')) this.panel.hidePopover();
    });
    this.spectrum.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      this.spectrum.setPointerCapture(e.pointerId);
      this.changePoint(e);
    });
    this.spectrum.addEventListener('pointermove', e => {
      if (this.spectrum.hasPointerCapture(e.pointerId)) this.changePoint(e);
    });
    this.panel.addEventListener('input', e => {
      const component = e.target.dataset.component;
      if (component) {
        this.hsv[component] = e.target.valueAsNumber / (component === 'hue' ? 1 : 100);
        this.apply(hexFromHSV(this.hsv));
      } else if (e.target === this.hex) {
        this.setError(false);
        const color = parseHex(this.hex.value);
        if (color) this.selectHex(color, true);
      }
    });
    this.hex.addEventListener('blur', () => this.finishHex());
    this.hex.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); if (this.finishHex()) this.close(); }
    });
    this.panel.addEventListener('click', e => {
      const preset = e.target.closest('[data-preset]');
      if (preset) this.selectHex(preset.dataset.preset);
    });
  }

  close() {
    this.panel.hidePopover();
    this.trigger.focus({preventScroll:true});
  }
  stopPositioning() {
    window.removeEventListener('resize', this.positionPanel);
    window.removeEventListener('scroll', this.positionPanel, true);
  }
  disconnectedCallback() { this.stopPositioning(); }
  positionPanel() {
    if (!this.isConnected || !this.panel.matches(':popover-open')) return;
    const box = this.trigger.getBoundingClientRect(), panel = this.panel;
    if (box.bottom < 0 || box.top > innerHeight) { panel.hidePopover(); return; }
    const below = innerHeight - box.bottom - 12;
    const above = box.top - 12;
    const opensBelow = below >= panel.offsetHeight || below >= above;
    const y = opensBelow ? box.bottom + 5 : box.top - panel.offsetHeight - 5;
    panel.style.setProperty('--origin', opensBelow ? 'top' : 'bottom');
    panel.style.left = Math.max(8, Math.min(box.left, innerWidth - panel.offsetWidth - 8)) + 'px';
    panel.style.top = Math.max(8, Math.min(y, innerHeight - panel.offsetHeight - 8)) + 'px';
  }
  changePoint(e) {
    const box = this.spectrum.getBoundingClientRect();
    const clamp = n => Math.max(0, Math.min(1, n));
    this.hsv.sat = clamp((e.clientX - box.left) / box.width);
    this.hsv.val = 1 - clamp((e.clientY - box.top) / box.height);
    this.apply(hexFromHSV(this.hsv));
  }
  setError(on) {
    this.hex.setAttribute('aria-invalid', String(on));
    this.querySelector('.rk-color-error').hidden = !on;
    if (this.panel.matches(':popover-open')) this.positionPanel();
  }
  finishHex() {
    const color = parseHex(this.hex.value, true);
    if (!color) { this.setError(true); return false; }
    this.selectHex(color);
    return true;
  }
  selectHex(color, keepDraft = false) {
    this.hsv = readHSV(color, this.hsv.hue);
    this.apply(color, keepDraft);
  }
  apply(color, keepDraft = false) {
    const changed = this.current !== color;
    this.current = color;
    this.draw(keepDraft);
    if (!changed) return;
    change(this.key, color);
  }
  draw(keepDraft = false) {
    const {hue,sat,val} = this.hsv;
    this.style.setProperty('--rk-current', this.current);
    this.style.setProperty('--rk-hue', hue);
    this.style.setProperty('--rk-x', (sat*100)+'%');
    this.style.setProperty('--rk-y', ((1-val)*100)+'%');
    this.querySelector('.rk-hex-value').textContent=this.current.toUpperCase();
    if (!keepDraft) {
      this.hex.value=this.current.toUpperCase();
      this.hex.setAttribute('aria-invalid','false');
      this.querySelector('.rk-color-error').hidden=true;
    }
    for (const range of this.querySelectorAll('[data-component]')) {
      const channel=range.dataset.component, number=Math.round(this.hsv[channel]*(channel==='hue'?1:100));
      range.value=number;
      range.setAttribute('aria-valuetext', number+(channel==='hue'?'°':' %'));
    }
    for (const button of this.querySelectorAll('[data-preset]')) button.setAttribute('aria-pressed',String(button.dataset.preset===this.current));
  }
}

customElements.define('rikai-color', RikaiColor);
