// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import Foundation
import StoreKit

@objc(NoyauBillingPlugin)
public class NoyauBillingPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NoyauBillingPlugin"
    public let jsName = "NoyauBilling"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProducts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
    ]

    @objc func getProducts(_ call: CAPPluginCall) {
        let ids = call.getArray("productIds", String.self) ?? [
            "com.getnoyau.app.home.monthly",
            "com.getnoyau.app.home.yearly",
        ]
        if #available(iOS 15.0, *) {
            Task {
                do {
                    let products = try await Product.products(for: Set(ids))
                    var list: [[String: Any]] = []
                    for product in products {
                        var freeTrial = false
                        if let subscription = product.subscription, subscription.introductoryOffer?.paymentMode == .freeTrial {
                            freeTrial = await subscription.isEligibleForIntroOffer
                        }
                        list.append([
                            "id": product.id,
                            "title": product.displayName,
                            "description": product.description,
                            "price": product.displayPrice,
                            "freeTrial": freeTrial,
                        ])
                    }
                    call.resolve(["available": !list.isEmpty, "platform": "ios", "products": list])
                } catch {
                    call.resolve(["available": false, "platform": "ios", "products": [], "error": error.localizedDescription])
                }
            }
        } else {
            call.resolve(["available": false, "platform": "ios", "products": []])
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        guard let productId = call.getString("productId"), !productId.isEmpty else {
            call.reject("productId requis.")
            return
        }
        if #available(iOS 15.0, *) {
            Task {
                do {
                    let products = try await Product.products(for: [productId])
                    guard let product = products.first else {
                        call.reject("Produit App Store introuvable ou non activé.")
                        return
                    }
                    let result = try await product.purchase()
                    switch result {
                    case .success(let verification):
                        switch verification {
                        case .verified(let transaction):
                            await transaction.finish()
                            call.resolve([
                                "platform": "ios",
                                "productId": transaction.productID,
                                "transactionId": String(transaction.id),
                                "originalTransactionId": String(transaction.originalID),
                            ])
                        case .unverified(_, let error):
                            call.reject("Transaction non vérifiée : \(error.localizedDescription)")
                        }
                    case .userCancelled:
                        call.reject("Achat annulé.")
                    case .pending:
                        call.resolve(["platform": "ios", "pending": true, "productId": productId])
                    @unknown default:
                        call.reject("Statut d'achat inconnu.")
                    }
                } catch {
                    call.reject(error.localizedDescription)
                }
            }
        } else {
            call.reject("StoreKit 2 requiert iOS 15 ou plus.")
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        if #available(iOS 15.0, *) {
            Task {
                // "Restore" must fetch purchases made on other devices too; Apple may ask for the Apple ID password here.
                try? await AppStore.sync()
                var items: [[String: Any]] = []
                for await verification in Transaction.currentEntitlements {
                    if case .verified(let transaction) = verification {
                        items.append([
                            "platform": "ios",
                            "productId": transaction.productID,
                            "transactionId": String(transaction.id),
                            "originalTransactionId": String(transaction.originalID),
                        ])
                    }
                }
                call.resolve(["restored": !items.isEmpty, "entitlements": items])
            }
        } else {
            call.resolve(["restored": false, "entitlements": []])
        }
    }
}
