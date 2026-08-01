import {
  jsonRequest,
  nextRoute,
} from '@rulereplay/next';

const route = nextRoute<
  { supplierId: string },
  { supplierId: string }
>({
  name: 'consumer-route',
  request: world =>
    jsonRequest(
      'http://rulereplay.local/api/suppliers',
      world,
    ),
  params: world => ({
    supplierId: world.supplierId,
  }),
  async handler(request, context) {
    const body = (await request.json()) as {
      supplierId: string;
    };
    const params = await context.params;
    return Response.json({
      matches:
        body.supplierId === params.supplierId,
    });
  },
});

const response = await route.run(
  { supplierId: 'supplier-1' },
  {
    lawId: 'consumer.next-route-is-installable',
    tier: 'route',
    seed: 1,
    run: 0,
    probe: {
      async hit() {},
    },
  },
);
const body = (await response.json()) as {
  matches: boolean;
};

if (!body.matches) {
  throw new Error('Next-route tarball consumer disagreed.');
}
