export const contentSections={
  PRODUCT:{slug:'san-pham',label:'Sản phẩm',title:'Tên sản phẩm',summary:'Mô tả ngắn trên danh mục',body:'Mô tả chi tiết sản phẩm'},
  ABOUT:{slug:'gioi-thieu',label:'Giới thiệu',title:'Tiêu đề giới thiệu',summary:'Giới thiệu ngắn trên trang chủ',body:'Câu chuyện, năng lực và khu vực phục vụ'},
  SERVICE:{slug:'dich-vu',label:'Dịch vụ',title:'Tên dịch vụ',summary:'Tóm tắt dịch vụ',body:'Phạm vi dịch vụ và cách đăng ký'},
  PROJECT:{slug:'du-an',label:'Dự án',title:'Tên dự án',summary:'Kết quả nổi bật',body:'Bối cảnh, phạm vi và kết quả thực hiện'},
  NEWS:{slug:'tin-tuc',label:'Tin tức',title:'Tiêu đề tin',summary:'Đoạn dẫn',body:'Nội dung bài viết'},
  CAREER:{slug:'tuyen-dung',label:'Tuyển dụng',title:'Vị trí tuyển dụng',summary:'Tóm tắt vị trí',body:'Công việc, yêu cầu và quyền lợi'},
  PARTNER:{slug:'doi-tac',label:'Đối tác',title:'Tên đối tác',summary:'Giới thiệu ngắn về đối tác',body:'Thông tin hợp tác',link:'Website đối tác'},
  SLIDE:{slug:'banner',label:'Banner trang chủ',title:'Tiêu đề banner',summary:'Thông điệp trên banner'},
  MILESTONE:{slug:'thanh-tuu',label:'Thành tựu',title:'Mốc hoặc số liệu nổi bật',summary:'Mô tả thành tựu'},
  SUPPORT:{slug:'ho-tro',label:'Nhân sự hỗ trợ',title:'Họ tên nhân sự',summary:'Vai trò hoặc nội dung hỗ trợ',link:'Liên kết liên hệ'}
};

export const websiteContentGroups=[
  ['Các trang website',['ABOUT','SERVICE','PROJECT','NEWS','CAREER','PARTNER']],
  ['Trang chủ và liên hệ',['SLIDE','MILESTONE','SUPPORT']]
];

export const contentSectionPath=kind=>'/quan-tri/noi-dung/muc/'+contentSections[kind].slug;
