import express from 'express';
import type { RequestHandler } from 'express';
import { requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  convertPartnershipRequest,
  deletePartnershipRequest,
  getPartnershipRequest,
  listPartnershipRequests,
  submitPartnershipRequest,
  updatePartnershipRequest,
  PARTNERSHIP_RECEIVED_MESSAGE,
} from '../services/partnership.service.js';
import type { PublicUser } from '../services/auth.service.js';
import {
  partnershipCreateSchema,
  partnershipListQuerySchema,
  partnershipUpdateSchema,
} from '../validators/partnership.schema.js';
import type {
  PartnershipCreateInput,
  PartnershipUpdateInput,
} from '../validators/partnership.schema.js';

function getRouteId(req: express.Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? (value[0] ?? '') : value;
}

const validateCreateBody: RequestHandler = validateBody(partnershipCreateSchema);
const validateUpdateBody: RequestHandler = validateBody(partnershipUpdateSchema);

/**
 * Honeypot guard: a filled `website` field means a bot (the field is hidden
 * from human visitors), so the route answers the same 201 success a real
 * submission gets — and stores nothing, notifies nobody.
 */
const honeypotGuard: RequestHandler = (req, res, next) => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.website === 'string' && body.website.trim() !== '') {
    res.status(201).json({ message: PARTNERSHIP_RECEIVED_MESSAGE });
    return;
  }
  next();
};

/**
 * The PUBLIC partnership-form endpoint («طلب شراكة»): no session — it is
 * mounted before the JWT middleware in app.ts. Per-IP rate limited against
 * spam, honeypot-guarded, and fully validated server-side.
 */
export function createPublicPartnershipRouter(submitLimiter: RequestHandler): express.Router {
  const router = express.Router();

  router.post(
    '/',
    submitLimiter,
    honeypotGuard,
    validateCreateBody,
    async (req, res) => {
      await submitPartnershipRequest(req.body as PartnershipCreateInput);
      res.status(201).json({ message: PARTNERSHIP_RECEIVED_MESSAGE });
    }
  );

  return router;
}

/**
 * Admin review surface for partnership requests: list / detail / status +
 * internal-notes updates / delete / convert-to-draft. Admin-only — deans and
 * students get the standard 403 from requireRole.
 */
export function createPartnershipRequestsRouter(): express.Router {
  const router = express.Router();
  router.use(requireRole('admin'));

  router.get('/', async (req, res, next) => {
    const parsed = partnershipListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      next(parsed.error);
      return;
    }
    const result = await listPartnershipRequests(parsed.data.status);
    res.json(result);
  });

  router.get('/:id', async (req, res) => {
    const request = await getPartnershipRequest(getRouteId(req));
    res.json({ request });
  });

  router.patch('/:id', validateUpdateBody, async (req, res) => {
    const request = await updatePartnershipRequest(
      getRouteId(req),
      req.body as PartnershipUpdateInput
    );
    res.json({ request });
  });

  router.delete('/:id', async (req, res) => {
    await deletePartnershipRequest(getRouteId(req));
    res.json({ message: 'تم حذف طلب الشراكة بنجاح' });
  });

  router.post('/:id/convert', async (req, res) => {
    const result = await convertPartnershipRequest(getRouteId(req), req.user as PublicUser);
    res.status(201).json(result);
  });

  return router;
}
