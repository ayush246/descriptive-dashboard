import { Component, computed, input } from '@angular/core';
import { Tone } from '../core/model';
import { Icon, IconName } from './icon';

const TONES: Record<Tone, { icon: IconName; label: string }> = {
  bad: { icon: 'alert', label: 'Needs attention' },
  good: { icon: 'check', label: 'Going well' },
  info: { icon: 'info', label: 'Good to know' },
};

@Component({
  selector: 'app-tone',
  imports: [Icon],
  template: `<span [class]="'tone ' + tone()"
    ><app-icon [name]="look().icon" />{{ look().label }}</span
  >`,
})
export class ToneTag {
  readonly tone = input.required<Tone>();
  protected readonly look = computed(() => TONES[this.tone()]);
}
