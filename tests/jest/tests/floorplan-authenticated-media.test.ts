import { jest } from '@jest/globals';
import { FloorplanElement } from '../../../src/components/floorplan/floorplan-element';
import type { HomeAssistant } from '../../../src/lib/homeassistant/types';
import { Utils } from '../../../src/lib/utils';
import { retry } from '../jest-common-utils';

describe('Authenticated media resources', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('authenticates a protected SVG and preserves query/cache options', async () => {
    const fetchWithAuth = jest
      .fn<NonNullable<HomeAssistant['fetchWithAuth']>>()
      .mockResolvedValue(new Response('private resource'));
    const publicFetch = jest.spyOn(globalThis, 'fetch');

    await expect(
      Utils.fetchText(
        '/media/local/floorplan/home.svg?variant=night',
        false,
        '',
        false,
        { fetchWithAuth }
      )
    ).resolves.toBe('private resource');

    expect(fetchWithAuth).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\/media\/local\/floorplan\/home\.svg\?variant=night&_=\d+$/
      ),
      { cache: 'no-store' }
    );
    expect(publicFetch).not.toHaveBeenCalled();
  });

  it('supports absolute same-origin URLs with browser caching enabled', async () => {
    const fetchWithAuth = jest
      .fn<NonNullable<HomeAssistant['fetchWithAuth']>>()
      .mockResolvedValue(new Response('cached resource'));
    await Utils.fetchText(
      `${window.location.origin}/media/local/floorplan/home.svg`,
      false,
      '',
      true,
      { fetchWithAuth }
    );
    expect(fetchWithAuth).toHaveBeenCalledWith(
      '/media/local/floorplan/home.svg',
      { cache: 'default' }
    );
  });

  it.each([
    ['/local/floorplan/home.svg', false],
    ['/local/floorplan/home.css', false],
    ['https://assets.example/media/local/home.svg', false],
    ['//assets.example/media/local/home.svg', false],
    ['http://localhost:8081/media/local/home.svg', false],
    ['https://localhost:8080/media/local/home.svg', false],
    ['/media/local/floorplan/home.svg', true],
  ])('does not use HA authentication for %s (demo: %s)', async (url, demo) => {
    const fetchWithAuth =
      jest.fn<NonNullable<HomeAssistant['fetchWithAuth']>>();
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('public resource'));
    await expect(
      Utils.fetchText(url, demo, '', true, { fetchWithAuth })
    ).resolves.toBe('public resource');
    expect(fetchWithAuth).not.toHaveBeenCalled();
  });

  it('reports missing authentication without falling back to an anonymous request', async () => {
    const publicFetch = jest.spyOn(globalThis, 'fetch');
    await expect(
      Utils.fetchText('/media/local/floorplan/home.svg', false, '', true)
    ).rejects.toThrow('Home Assistant authentication is unavailable');
    expect(publicFetch).not.toHaveBeenCalled();
  });

  it('reports an authenticated HTTP failure without retrying anonymously', async () => {
    const fetchWithAuth = jest
      .fn<NonNullable<HomeAssistant['fetchWithAuth']>>()
      .mockResolvedValue(new Response('', { status: 401 }));
    const publicFetch = jest.spyOn(globalThis, 'fetch');
    await expect(
      Utils.fetchText('/media/local/floorplan/home.svg', false, '', true, {
        fetchWithAuth,
      })
    ).rejects.toThrow('HTTP 401');
    expect(publicFetch).not.toHaveBeenCalled();
  });

  it('authenticates the SVG while keeping the separate public stylesheet unchanged', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path id="room"/></svg>';
    const css = '#room { fill: blue; }';
    const fetchWithAuth = jest
      .fn<NonNullable<HomeAssistant['fetchWithAuth']>>()
      .mockResolvedValue(new Response(svg));
    const publicFetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(css));
    const hass: HomeAssistant = {
      states: {},
      dockedSidebar: 'auto',
      callService: async () => {
        throw new Error('Unexpected service call');
      },
      callWS: async () => {
        throw new Error('Unexpected WebSocket call');
      },
      fetchWithAuth,
    };
    const element = new FloorplanElement();
    element.hass = hass;
    document.body.appendChild(element);
    try {
      await element.updateComplete;
      const loaded = await element.loadFloorplanSvg({
        location: '/media/local/floorplan/home.svg',
        cache: true,
      });
      await element.loadStyleSheet('/local/floorplan/home.css');
      expect(loaded.querySelector('#room')).not.toBeNull();
      expect(
        Array.from(
          element.shadowRoot?.querySelectorAll('style') ?? [],
          (style) => style.textContent
        )
      ).toContain(css);
      expect(fetchWithAuth).toHaveBeenCalledTimes(1);
      expect(publicFetch).toHaveBeenCalledTimes(1);
      expect(publicFetch.mock.calls[0][0]).toHaveProperty(
        'url',
        expect.stringContaining('/local/floorplan/home.css')
      );
    } finally {
      element.remove();
    }
  });

  it('waits for the initial HA context when configuration arrives first', async () => {
    const fetchWithAuth = jest
      .fn<NonNullable<HomeAssistant['fetchWithAuth']>>()
      .mockResolvedValue(
        new Response(
          '<svg xmlns="http://www.w3.org/2000/svg"><path id="room"/></svg>'
        )
      );
    const publicFetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (request) => {
        const url = request instanceof Request ? request.url : String(request);
        if (url.includes('.yaml')) {
          return new Response(
            'image: /media/local/floorplan/home.svg\nstylesheet: /local/floorplan/home.css\nrules: []'
          );
        }
        if (url.includes('.css')) return new Response('#room { fill: blue; }');
        throw new Error('Unexpected public request: ' + url);
      });
    const element = new FloorplanElement();
    element._config = '/local/floorplan/config.yaml';
    document.body.appendChild(element);
    try {
      await element.updateComplete;
      expect(fetchWithAuth).not.toHaveBeenCalled();
      expect(publicFetch).not.toHaveBeenCalled();
      element.hass = {
        states: {},
        dockedSidebar: 'auto',
        callService: async () => {
          throw new Error('Unexpected service call');
        },
        callWS: async () => {
          throw new Error('Unexpected WebSocket call');
        },
        fetchWithAuth,
      };
      await retry(
        async () => {
          expect(element.shadowRoot?.querySelector('#room')).not.toBeNull();
        },
        10,
        50
      );
      expect(fetchWithAuth).toHaveBeenCalledTimes(1);
      expect(publicFetch).toHaveBeenCalledTimes(2);
    } finally {
      element.remove();
    }
  });
});
