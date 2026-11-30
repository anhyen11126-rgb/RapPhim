import React from 'react';
import { Navigate, useLocation, Outlet } from 'react-router-dom';

const AdminProtectedRoute = () => {
  const location = useLocation();

  const token = localStorage.getItem('token') || sessionStorage.getItem('token');
  const user = (() => {
    try {
      return JSON.parse(
        localStorage.getItem('user') ||
        localStorage.getItem('adminUser') ||
        sessionStorage.getItem('user') ||
        sessionStorage.getItem('adminUser') ||
        '{}'
      );
    } catch {
      return {};
    }
  })();

  const isStaffOrAdmin = token && ['ADMIN', 'STAFF'].includes(user?.role);

  if (!isStaffOrAdmin) {
    // Tự động chuyển hướng về trang /login duy nhất, kèm ghi nhớ trang quản trị đang muốn vào
    return (
      <Navigate
        to="/login"
        state={{
          from: location.pathname,
          adminRequired: true,
          message: 'Vui lòng đăng nhập bằng tài khoản Nhân viên CSKH hoặc Quản trị viên để truy cập trang này.',
        }}
        replace
      />

    );
  }

  // Nếu là tài khoản Nhân viên CSKH (STAFF) truy cập vào các trang quản trị khác ngoài CSKH -> điều hướng về hộp thư CSKH
  if (user?.role === 'STAFF' && !location.pathname.startsWith('/admin/support-chat')) {
    return <Navigate to="/admin/support-chat" replace />;
  }

  return <Outlet />;
};

export default AdminProtectedRoute;

