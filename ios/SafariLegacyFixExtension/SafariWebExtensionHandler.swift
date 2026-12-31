import SafariServices
import os.log

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message: Any?
        if #available(iOS 15.0, *) {
            message = item?.userInfo?[SFExtensionMessageKey]
        } else {
            message = item?.userInfo?["message"]
        }

        os_log(.default, "SafariLegacyFixExtension received native message: %@", String(describing: message))

        let response = NSExtensionItem()
        let payload: [String: Any] = [
            "status": "ok",
            "version": "1.0.0",
            "systemVersion": UIDevice.current.systemVersion
        ]
        if #available(iOS 15.0, *) {
            response.userInfo = [SFExtensionMessageKey: payload]
        } else {
            response.userInfo = ["message": payload]
        }
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
