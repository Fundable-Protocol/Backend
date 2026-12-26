import EnhancedRouter from "../../../utils/enhancedRouter"
import { listTokens } from "./token.controller"

const router = new EnhancedRouter()
router.get("/", listTokens)
export default router.getRouter()
