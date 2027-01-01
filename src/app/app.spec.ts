import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { App } from './app';
import { routes } from './app.routes';
import { Store } from './core/store';

const SETTINGS = { imported: [] };

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('dd:settings', JSON.stringify(SETTINGS));
    TestBed.configureTestingModule({
      providers: [provideRouter(routes, withComponentInputBinding())],
    });
  });

  async function openSample(): Promise<Store> {
    const store = TestBed.inject(Store);
    await store.openDataset('sample');
    return store;
  }

  it('shows the board of the dataset in the address', async () => {
    const harness = await RouterTestingHarness.create('/d/sample');
    await harness.fixture.whenStable();
    const page = harness.routeNativeElement!;
    expect(page.querySelector('h1')?.textContent).toContain('Sample shop');
    expect(page.querySelector('.brief h2')?.textContent).toContain('Revenue came to');
    expect(page.querySelectorAll('gridster-item').length).toBeGreaterThan(5);
  });

  it('says so when the data in the address is not there', async () => {
    const harness = await RouterTestingHarness.create('/d/nothing-here');
    await vi.waitFor(async () => {
      await harness.fixture.whenStable();
      const alert = harness.routeNativeElement!.querySelector('[role=alert]');
      expect(alert?.textContent).toContain('could not be opened');
    });
  });

  it('has the navigation, with a link to every feed', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelectorAll('nav a[href^="/d/"]').length).toBe(12);
  });

  it('keeps the baseline of a tracked insight', async () => {
    const store = await openSample();
    const insight = store.insights().find((i) => i.kind === 'hidden' || i.kind === 'change')!;
    store.track(insight);
    expect(store.isTracked(insight)).toBe(true);
    expect(store.progress(store.actions()[0])?.before).toBeTruthy();
  });

  it('saves a move that the grid already wrote into the widget', async () => {
    const store = await openSample();
    const widget = store.board().widgets[0];
    widget.x = 3;
    store.moveWidget(widget.id, widget);
    TestBed.tick();
    const saved = JSON.parse(localStorage.getItem('dd:workspace:sample')!);
    expect(saved.boards[0].widgets[0].x).toBe(3);
  });

  it('brings a removed chart back with undo', async () => {
    const store = await openSample();
    const count = store.board().widgets.length;
    store.removeWidget(store.board().widgets[0]);
    expect(store.board().widgets.length).toBe(count - 1);
    store.undo();
    expect(store.board().widgets.length).toBe(count);
  });

  it('takes an added chart off again with undo', async () => {
    const store = await openSample();
    const count = store.board().widgets.length;
    const id = store.saveDraft({ type: 'kpi', title: '', measure: store.measures()[0].id });
    expect(store.board().widgets.at(-1)!.id).toBe(id);
    store.undo();
    expect(store.board().widgets.length).toBe(count);
  });

  it('sets and clears the filter of one column', async () => {
    const store = await openSample();
    const field = store.dataset()!.fields.find((f) => f.type === 'category')!.name;
    const [a, b] = store.dataset()!.categories[field].dict;
    store.setFilter(field, [a]);
    store.setFilter(field, [a, b]);
    expect(store.filters()).toEqual([{ field, values: [a, b] }]);
    store.setFilter(field, []);
    expect(store.filters()).toEqual([]);
  });
});

describe('Actions of all datasets', () => {
  const action = {
    id: 'a1',
    title: 'Call the supplier',
    why: '',
    status: 'todo',
    owner: '',
    due: '',
    created: '2026-01-01T00:00:00Z',
    baseline: { measure: 'm', filters: [], value: 1200, days: 7, through: 20000 },
  };
  const measure = { id: 'm', label: 'Cost', kind: 'sum', field: 'cost', unit: '$', better: 'down' };
  const stored = () => JSON.parse(localStorage.getItem('dd:workspace:other')!);

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      'dd:workspace:other',
      JSON.stringify({ boards: [], measures: [measure], actions: [action] }),
    );
  });

  it('lists, changes, deletes and restores an action of a dataset that is not open', async () => {
    const store = TestBed.inject(Store);
    await store.openDataset('sample');
    store.addAction('Mine');
    expect(
      store
        .allActions()
        .map((t) => t.dataset)
        .sort(),
    ).toEqual(['other', 'sample']);
    const other = store.allActions().find((t) => t.dataset === 'other')!;
    expect(store.progressOf(other)).toMatchObject({ label: 'Cost', before: '$1,200', now: null });

    store.changeTracked(other, { status: 'done' });
    expect(stored().actions[0].status).toBe('done');
    expect(stored().measures.length).toBe(1);
    expect(store.allOpen()).toBe(1);

    store.removeTracked(other);
    expect(stored().actions).toEqual([]);
    store.undo();
    expect(stored().actions.length).toBe(1);
  });

  it('drops an undo that belongs to another board', async () => {
    const store = TestBed.inject(Store);
    await store.openDataset('sample');
    store.removeWidget(store.board().widgets[0]);
    expect(store.toast()?.undo).toBeTruthy();
    store.dataset.set({ ...store.dataset()!, id: 'other' });
    await store.openDataset('sample');
    expect(store.toast()).toBeNull();
  });
});
