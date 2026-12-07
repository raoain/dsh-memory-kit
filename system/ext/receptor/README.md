# 接收器（receptor）：外部 → 标准数字信号

接收器是膜上的输入端口。一个设备一个文件夹：`receptor\<device>\`。

驱动只是初级转换器，只做“设备值 → 标准 SIG”，不判断、不派发、不写主体账。入口信号带 `cell=对应器官编号`（见 `core\interface\registry.json` 的空位/已挂格）。
