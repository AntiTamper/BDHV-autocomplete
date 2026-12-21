export const mockLesson = Object.freeze({
  id: 'synthetic-lesson-01',
  title: 'Thực hành bảng tính: dữ liệu và biểu đồ',
  sections: [
    {
      title: 'Chuẩn bị dữ liệu',
      video: Object.freeze({ duration: 486, currentTime: 0, playbackRate: 1, ended: false }),
    },
    {
      title: 'Kiểm tra cuối bài',
      questions: Object.freeze([
        Object.freeze({
          key: 'synthetic-q1',
          text: 'Khi sắp xếp bảng, thao tác nào giữ các hàng dữ liệu đi cùng nhau?',
          type: 'single',
          options: Object.freeze([
            'Chọn toàn bộ vùng dữ liệu trước khi sắp xếp',
            'Chọn riêng cột cần sắp xếp',
            'Ẩn các cột còn lại',
            'Đổi màu tiêu đề cột',
          ]),
          selected: Object.freeze([]),
        }),
        Object.freeze({
          key: 'synthetic-q2',
          text: 'Chọn các thao tác giúp biểu đồ dễ đọc hơn.',
          type: 'multiple',
          options: Object.freeze([
            'Đặt tiêu đề mô tả nội dung',
            'Gắn nhãn trục khi cần',
            'Dùng nhiều màu gần giống nhau cho mọi chuỗi',
            'Bỏ chú giải dù có nhiều chuỗi dữ liệu',
          ]),
          selected: Object.freeze([]),
        }),
      ]),
    },
  ],
});

export const mockAnswerEntries = Object.freeze([
  Object.freeze({
    question: 'Khi sắp xếp bảng, thao tác nào giữ các hàng dữ liệu đi cùng nhau?',
    options: Object.freeze([
      'Chọn toàn bộ vùng dữ liệu trước khi sắp xếp',
      'Chọn riêng cột cần sắp xếp',
      'Ẩn các cột còn lại',
      'Đổi màu tiêu đề cột',
    ]),
    answers: Object.freeze(['Chọn toàn bộ vùng dữ liệu trước khi sắp xếp']),
  }),
  Object.freeze({
    question: 'Chọn các thao tác giúp biểu đồ dễ đọc hơn.',
    options: Object.freeze([
      'Đặt tiêu đề mô tả nội dung',
      'Gắn nhãn trục khi cần',
      'Dùng nhiều màu gần giống nhau cho mọi chuỗi',
      'Bỏ chú giải dù có nhiều chuỗi dữ liệu',
    ]),
    answers: Object.freeze([
      'Đặt tiêu đề mô tả nội dung',
      'Gắn nhãn trục khi cần',
    ]),
  }),
]);
