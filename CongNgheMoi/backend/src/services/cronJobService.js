const cron = require('node-cron');
const OrderModel = require('../models/orderModel');

const startCronJobs = () => {
    console.log('[CronJob] Initialized. Will check for order groupings every minute.');

    // Chạy mỗi phút (* * * * *)
    cron.schedule('* * * * *', async () => {
        console.log(`[CronJob] Running at ${new Date().toISOString()}...`);
        try {
            // Lấy ra các nhóm (Tòa nhà - Tầng) có khu vực đang có đơn chờ trên 15 phút
            const groups = await OrderModel.getPendingGroups();

            for (const group of groups) {
                const { toaNha, tang } = group;

                // Lấy tất cả các maDonHang thuộc đang ở mode chờ ghép đơn ở khu vực này 
                // Cứ có ít nhất 1 thằng đợt này nổ (>= 15p) là đem cả rổ những thằng khác đang hóng đi xét luôn
                const pendingOrders = await OrderModel.getPendingOrdersByGroup(toaNha, tang);

                if (pendingOrders.length === 0) continue;

                // Quy định gom đơn được thống nhất: Nếu có TỪ 2 ĐƠN trở lên thì mới gom
                if (pendingOrders.length >= 2) {
                    console.log(`[CronJob] Grouping ${pendingOrders.length} orders for ${toaNha}-${tang}`);
                    await OrderModel.groupOrdersToDelivery(toaNha, tang, pendingOrders);
                } else {
                    // Nếu sau 15p mà không tích đủ ít nhất 2 đơn -> Sẽ hủy đơn
                    console.log(`[CronJob] Canceling ${pendingOrders.length} order(s) for ${toaNha}-${tang} due to insufficient match.`);
                    await OrderModel.cancelOrders(pendingOrders);
                }
            }
        } catch (error) {
            console.error('[CronJob Error] Error while processing grouped orders:', error);
        }
    });
};

module.exports = { startCronJobs };
