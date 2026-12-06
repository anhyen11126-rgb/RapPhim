import express from 'express';
import { authenticateAdmin } from '../middleware/authMiddleware.js';
import {
  getRooms,
  createRoom,
  updateRoom,
  updateRoomMaintenance,
  deleteRoom,
} from '../controllers/roomController.js';

const router = express.Router();

router.get('/', getRooms);
router.post('/', authenticateAdmin, createRoom);
router.put('/:id/maintenance', authenticateAdmin, updateRoomMaintenance);
router.put('/:id', authenticateAdmin, updateRoom);
router.delete('/:id', authenticateAdmin, deleteRoom);

export default router;

