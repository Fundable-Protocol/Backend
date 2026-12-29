import { Router } from "express";
import { requireJwtAuthApi } from "../../../appMiddlewares/jwtAuth.api";
import {
  createApiKeyController,
  listApiKeysController,
  revokeApiKeyController,
} from "./apiKey.controller";

const router = Router();

router.use(requireJwtAuthApi);
router.post("/", createApiKeyController);
router.get("/", listApiKeysController);
router.delete("/:id", revokeApiKeyController);

export default router;
