const express = require('express');
const router = express.Router();
const OrderController = require('../controllers/orderController');
const { verifyToken, authorizeRole } = require('../middleware/authMiddleware');

router.use(verifyToken);

// Khách hàng (role 1)
router.post('/checkout', authorizeRole([1]), OrderController.checkout);           // Đặt hàng
router.get('/area-orders', authorizeRole([1]), OrderController.getAreaOrders);    // Đơn cùng khu vực
router.get('/my', authorizeRole([1]), OrderController.getMyOrders);               // Lịch sử đơn của tôi
router.post('/my/:id/cancel', authorizeRole([1]), OrderController.cancelOrder);   // Hủy đơn hàng

// Nhân viên gian hàng (role 2)
router.get('/staff-pending', authorizeRole([2]), OrderController.getStaffOrders); // Đơn cần chuẩn bị
router.put('/:id/ready', authorizeRole([2]), OrderController.markOrderReady);     // Đánh dấu xong

module.exports = router;
