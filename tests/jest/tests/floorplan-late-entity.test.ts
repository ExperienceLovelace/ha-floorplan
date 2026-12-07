import '@testing-library/jest-dom';
import '../../../src/components/floorplan-examples/floorplan-examples';
import { FloorplanElement } from '../../../src/components/floorplan/floorplan-element';
import {
  createFloorplanExampleElement,
  getFloorplanExampleElement,
  getFloorplanElement,
  getFloorplanSvg,
} from '../jest-floorplan-utils';
import { retry } from '../jest-common-utils';

// An entity that is not in hass.states when the card first renders (e.g. HA still starting after a restart)
// should be handled once it appears, like any other state change.
describe('Entity missing at first render', () => {
  afterEach(() => {
    document.querySelector('floorplan-example')?.remove();
  });

  it('handles an entity that appears after the initial load', async () => {
    createFloorplanExampleElement(
      {
        name: 'TestPlate',
        dir: 'test_plate',
        configYaml: `title: TestPlate
config:
  image: /local/floorplan/examples/test_plate/test_plate.svg
  stylesheet: /local/floorplan/examples/test_plate/test_plate.css
  rules:
    - entity: light.early
      element: temp-icons
      state_action:
        action: call-service
        service: floorplan.class_set
        service_data: 'early-\${entity.state}'
    - entity: light.late
      element: radar-bg
      hover_action: hover-info
      state_action:
        action: call-service
        service: floorplan.class_set
        service_data: 'late-\${entity.state}'
`,
        // Only light.early exists when the card renders; light.late is added below.
        simulationYaml: `
simulations:
  - entity: light.early
    state: 'off'
`,
        isCard: true,
      },
      'examples',
      true,
      () => {}
    );

    const fp = await getFloorplanElement();
    expect(fp).toBeInstanceOf(FloorplanElement);
    const svg = await getFloorplanSvg();
    const early = () => svg.querySelector('#temp-icons') as SVGElement;
    const late = () => svg.querySelector('#radar-bg') as SVGElement;

    // Initial render done: light.early drawn, light.late absent from hass.states.
    await retry(
      async () => {
        expect(fp.isRulesLoaded).toBe(true);
        expect(early().classList.contains('early-off')).toBe(true);
      },
      10,
      500
    );
    expect(fp.hass.states['light.late']).toBeUndefined();

    // Hovering an entity that hasn't appeared yet must not throw (hover-info reads its state).
    const lateInfo = fp.entityInfos['light.late'];
    expect(lateInfo).toBeDefined();
    const lateSvgInfo = Object.values(lateInfo.ruleInfos[0].svgElementInfos)[0];
    expect(() =>
      fp.handleEntityIdSetHoverOver('light.late', lateSvgInfo)
    ).not.toThrow();

    // Both entities change in the same update: light.early (already known) and light.late (new).
    const simulator = (await getFloorplanExampleElement()).simulator!;
    const now = new Date().toISOString();
    simulator.onEntityStatesChanged([
      {
        entity_id: 'light.early',
        state: 'on',
        attributes: {},
        last_changed: now,
        last_updated: now,
        context: {},
      },
      {
        entity_id: 'light.late',
        state: 'on',
        attributes: {},
        last_changed: now,
        last_updated: now,
        context: {},
      },
    ] as never);

    await retry(
      async () => {
        expect(fp.hass.states['light.late']?.state).toBe('on');
        expect(early().classList.contains('early-on')).toBe(true); // control: known entity updates
      },
      10,
      500
    );

    // light.late appeared after the initial load: its rule runs too.
    await retry(
      async () => {
        expect(late().classList.contains('late-on')).toBe(true);
      },
      6,
      500
    );
  });
});
