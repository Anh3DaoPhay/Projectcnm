// models/orderModel.js
const db = require('../config/db');

const OrderModel = {
    // 1. Tạo đơn hàng mới với kiểm tra và trừ tồn kho tự động
    createOrder: async (orderData) => {
        const { maTaiKhoan, toaNha, tang, phong, tongTien, items } = orderData;

        return db.withTransaction(async (connection) => {
            // ── Bước 1: Kiểm tra tồn kho cho từng món ──
            for (const item of items) {
                const [stockRows] = await connection.execute(
                    'SELECT soLuongTon, tenMonAn, daXoa, trangThai FROM monan WHERE maMonAn = ?',
                    [item.maMonAn]
                );

                if (!stockRows || stockRows.length === 0) {
                    throw new Error(`Món ăn (ID: ${item.maMonAn}) không tồn tại.`);
                }
                const dish = stockRows[0];
                if (dish.daXoa === 1) {
                    throw new Error(`"${dish.tenMonAn}" đã ngừng bán.`);
                }
                const currentStock = dish.soLuongTon ?? 99;
                if (currentStock < item.soLuong) {
                    throw new Error(`"${dish.tenMonAn}" chỉ còn ${currentStock} phần. Vui lòng giảm số lượng.`);
                }
            }

            // ── Bước 2: Tạo bản ghi donhang ──
            const [orderResult] = await connection.execute(
                `INSERT INTO donhang (maTaiKhoan, toaNha, tang, phong, tongTien, trangThaiDonHang, thoiGianDat) 
                 VALUES (?, ?, ?, ?, ?, 'choGhepDon', NOW())`,
                [maTaiKhoan, toaNha, tang, phong, tongTien]
            );
            const newOrderId = orderResult.insertId;

            // ── Bước 3: Tạo chitietdonhang + trừ tồn kho từng món ──
            for (const item of items) {
                await connection.execute(
                    `INSERT INTO chitietdonhang (maDonHang, maMonAn, soLuong, giaTien) VALUES (?, ?, ?, ?)`,
                    [newOrderId, item.maMonAn, item.soLuong, item.giaTien]
                );

                // Trừ tồn kho (dùng điều kiện soLuongTon >= soLuong để an toàn)
                const [updateResult] = await connection.execute(
                    'UPDATE monan SET soLuongTon = soLuongTon - ? WHERE maMonAn = ? AND soLuongTon >= ?',
                    [item.soLuong, item.maMonAn, item.soLuong]
                );
                if (updateResult.affectedRows === 0) {
                    throw new Error(`Lỗi tồn kho khi trừ món (ID: ${item.maMonAn}). Vui lòng thử lại.`);
                }
            }

            // ── Bước 4: Xóa giỏ hàng sau khi đặt thành công ──
            await connection.execute(
                'DELETE FROM giohang WHERE maTaiKhoan = ?',
                [maTaiKhoan]
            );

            return newOrderId;
        });
    },

    // 2. Lấy các đơn đang chờ ghép trong cùng khu vực (toaNha + tang)
    getAreaOrders: async (toaNha, tang) => {
        const rows = await db.query(`
            SELECT d.maDonHang, d.trangThaiDonHang, d.thoiGianDat,
                   tk.hoTen as tenKhach,
                   GROUP_CONCAT(m.tenMonAn ORDER BY m.tenMonAn SEPARATOR ', ') as danhSachMon
            FROM donhang d
            JOIN taikhoan tk ON d.maTaiKhoan = tk.maTaiKhoan
            JOIN chitietdonhang ct ON d.maDonHang = ct.maDonHang
            JOIN monan m ON ct.maMonAn = m.maMonAn
            WHERE d.toaNha = ? AND d.tang = ?
              AND d.trangThaiDonHang IN ('choGhepDon', 'dangChuanBi')
            GROUP BY d.maDonHang
            ORDER BY d.thoiGianDat ASC
        `, [toaNha, tang]);
        return rows;
    },

    // 3. Lấy lịch sử đơn của user (kèm trạng thái đã đánh giá)
    getMyOrders: async (maTaiKhoan) => {
        const rows = await db.query(`
            SELECT d.maDonHang, d.toaNha, d.tang, d.phong,
                   d.tongTien, d.trangThaiDonHang, d.thoiGianDat,
                   GROUP_CONCAT(DISTINCT m.tenMonAn ORDER BY m.tenMonAn SEPARATOR ', ') as danhSachMon,
                   MIN(m.maMonAn) as maMonAnDauTien,
                   MIN(m.tenMonAn) as tenMonAnDauTien,
                   GROUP_CONCAT(DISTINCT m.maMonAn ORDER BY m.maMonAn SEPARATOR ',') as dsMonAn,
                   (
                       SELECT COUNT(*)
                       FROM chitietdonhang ct2
                       WHERE ct2.maDonHang = d.maDonHang
                   ) as tongMon,
                   (
                       SELECT COUNT(*)
                       FROM danhgia dg
                       JOIN chitietdonhang ct3 ON dg.maMonAn = ct3.maMonAn
                       WHERE dg.maDonHang = d.maDonHang AND ct3.maDonHang = d.maDonHang
                   ) as soMonDaDanhGia
            FROM donhang d
            JOIN chitietdonhang ct ON d.maDonHang = ct.maDonHang
            JOIN monan m ON ct.maMonAn = m.maMonAn
            WHERE d.maTaiKhoan = ?
            GROUP BY d.maDonHang
            ORDER BY d.thoiGianDat DESC
            LIMIT 20
        `, [maTaiKhoan]);
        return rows;
    },

    // 4. Nhân viên gian hàng đánh dấu đơn đã xong
    markOrderReady: async (maDonHang) => {
        const result = await db.query(
            "UPDATE donhang SET trangThaiDonHang = 'choGiaoHang' WHERE maDonHang = ? AND trangThaiDonHang = 'dangChuanBi'",
            [maDonHang]
        );
        return result.affectedRows > 0;
    },

    // 5. Kiểm tra và cập nhật nhóm sang 'dangGiao' nếu tất cả đơn trong nhóm đã xong
    checkAndUpdateGroup: async (maDonHang) => {
        const rows = await db.query(
            'SELECT maNhomGiaoHang FROM donhang WHERE maDonHang = ?',
            [maDonHang]
        );
        if (!rows[0] || !rows[0].maNhomGiaoHang) return false;

        const maNhom = rows[0].maNhomGiaoHang;
        const stats = await db.query(`
            SELECT 
                COUNT(*) as tongDon,
                SUM(CASE WHEN trangThaiDonHang = 'choGiaoHang' THEN 1 ELSE 0 END) as donXong
            FROM donhang WHERE maNhomGiaoHang = ?
        `, [maNhom]);

        const { tongDon, donXong } = stats[0];
        if (Number(tongDon) > 0 && Number(tongDon) === Number(donXong)) {
            await db.query(
                "UPDATE nhomgiaohang SET trangThaiNhom = 'dangGiao' WHERE maNhomGiaoHang = ?",
                [maNhom]
            );
            return true;
        }
        return false;
    },

    // ============ CronJob helpers ============

    getPendingGroups: async () => {
        return db.query(`
            SELECT toaNha, tang, COUNT(*) as slDon, MIN(thoiGianDat) as thoiGianDatCuNhat
            FROM donhang
            WHERE trangThaiDonHang = 'choGhepDon'
            GROUP BY toaNha, tang
            HAVING TIMESTAMPDIFF(MINUTE, MIN(thoiGianDat), NOW()) >= 15
        `);
    },

    getPendingOrdersByGroup: async (toaNha, tang) => {
        const rows = await db.query(
            "SELECT maDonHang FROM donhang WHERE trangThaiDonHang = 'choGhepDon' AND toaNha = ? AND tang = ?",
            [toaNha, tang]
        );
        return rows.map(r => r.maDonHang);
    },

    cancelOrders: async (orderIds) => {
        if (!orderIds || orderIds.length === 0) return;
        return db.query(
            "UPDATE donhang SET trangThaiDonHang = 'daHuy' WHERE maDonHang IN (?)",
            [orderIds]
        );
    },

    groupOrdersToDelivery: async (toaNha, tang, orderIds) => {
        return db.withTransaction(async (connection) => {
            const [nhomRes] = await connection.execute(
                "INSERT INTO nhomgiaohang (toaNha, tang, thoiGianTaoNhom, trangThaiNhom) VALUES (?, ?, NOW(), 'choGiaoHang')",
                [toaNha, tang]
            );
            const maNhom = nhomRes.insertId;

            await connection.execute(
                "UPDATE donhang SET maNhomGiaoHang = ?, trangThaiDonHang = 'dangChuanBi' WHERE maDonHang IN (?)",
                [maNhom, orderIds]
            );

            return maNhom;
        });
    },

    // Lấy danh sách đơn 'dangChuanBi' thuộc gian hàng của nhân viên
    getOrdersForStaff: async (maGianHang) => {
        return db.query(`
            SELECT DISTINCT d.maDonHang, d.toaNha, d.tang, d.phong,
                   d.trangThaiDonHang, d.thoiGianDat, d.maNhomGiaoHang,
                   tk.hoTen as tenKhach,
                   GROUP_CONCAT(m.tenMonAn, ' x', ct.soLuong ORDER BY m.tenMonAn SEPARATOR ', ') as danhSachMon
            FROM donhang d
            JOIN chitietdonhang ct ON d.maDonHang = ct.maDonHang
            JOIN monan m ON ct.maMonAn = m.maMonAn
            JOIN taikhoan tk ON d.maTaiKhoan = tk.maTaiKhoan
            WHERE m.maGianHang = ?
              AND d.trangThaiDonHang = 'dangChuanBi'
            GROUP BY d.maDonHang
            ORDER BY d.thoiGianDat ASC
        `, [maGianHang]);
    }
};

module.exports = OrderModel;
